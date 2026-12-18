/*
Copyright (C) 2023-2026 QuantumNous

This program is free software: you can redistribute it and/or modify
it under the terms of the GNU Affero General Public License as
published by the Free Software Foundation, either version 3 of the
License, or (at your option) any later version.

This program is distributed in the hope that it will be useful,
but WITHOUT ANY WARRANTY; without even the implied warranty of
MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE. See the
GNU Affero General Public License for more details.

You should have received a copy of the GNU Affero General Public License
along with this program. If not, see <https://www.gnu.org/licenses/>.

For commercial licensing, please contact support@quantumnous.com
*/
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'

import { ROLE } from '@/lib/roles'
import { useAuthStore } from '@/stores/auth-store'

import { IQCheckCard } from '../components/iq-check-card'
import { IQCheckGroupRow } from '../components/iq-check-group-row'
import {
  IQ_CHECK_IFRAME_OFFSCREEN_UNMOUNT_MS,
  IQ_CHECK_IFRAME_SCROLL_SETTLE_MS,
} from '../hooks/use-deferred-iframe-mount'
import { IQCheck } from '../index'
import type { IQCheckResultItem, IQCheckResultsResponse } from '../types'

const iqCheckApiMocks = vi.hoisted(() => ({
  getIQCheckResults: vi.fn<() => Promise<IQCheckResultsResponse>>(),
  getIQCheckConfig: vi.fn(),
  updateIQCheckConfig: vi.fn(),
  triggerIQCheckRun: vi.fn(),
  deleteIQCheckResult: vi.fn(),
}))

vi.mock('../api', () => iqCheckApiMocks)

class ControllableIntersectionObserver {
  static instances: ControllableIntersectionObserver[] = []
  private readonly callback: IntersectionObserverCallback
  readonly observed = new Set<Element>()

  constructor(callback: IntersectionObserverCallback) {
    this.callback = callback
    ControllableIntersectionObserver.instances.push(this)
  }

  observe(element: Element): void {
    this.observed.add(element)
  }

  unobserve(element: Element): void {
    this.observed.delete(element)
  }

  disconnect(): void {
    this.observed.clear()
  }

  takeRecords(): IntersectionObserverEntry[] {
    return []
  }

  emit(element: Element, isIntersecting: boolean): void {
    this.callback(
      [
        {
          target: element,
          isIntersecting,
          intersectionRatio: isIntersecting ? 1 : 0,
        } as IntersectionObserverEntry,
      ],
      this as unknown as IntersectionObserver
    )
  }
}

function makeItem(id: number, groupName: string): IQCheckResultItem {
  const now = Math.floor(Date.now() / 1000)
  return {
    id,
    run_id: `run_${id}`,
    group_name: groupName,
    model: `model-${id}`,
    prompt: 'Draw a pelican',
    status: 'succeeded',
    html_content: `<!DOCTYPE html><html><body><div>Card ${id}</div></body></html>`,
    duration_ms: 1500,
    created_at: now - id * 60,
    expires_at: now + 23 * 3600,
  }
}

describe('IQCheck virtualization and iframe lifecycle', () => {
  const originalIntersectionObserver = globalThis.IntersectionObserver

  beforeEach(() => {
    vi.clearAllMocks()
    ControllableIntersectionObserver.instances = []
    useAuthStore.setState({
      auth: {
        ...useAuthStore.getState().auth,
        user: {
          id: 1,
          username: 'member',
          display_name: 'Member',
          role: ROLE.USER,
          status: 1,
          email: '',
          quota: 0,
          used_quota: 0,
          request_count: 0,
          group: 'default',
          aff_code: '',
          aff_count: 0,
          aff_quota: 0,
          aff_history_quota: 0,
          inviter_id: 0,
        },
        accessToken: 'test-token',
      },
    })
  })

  afterEach(() => {
    vi.useRealTimers()
    Object.defineProperty(globalThis, 'IntersectionObserver', {
      configurable: true,
      writable: true,
      value: originalIntersectionObserver,
    })
    useAuthStore.setState({
      auth: {
        ...useAuthStore.getState().auth,
        user: null,
        accessToken: '',
      },
    })
  })

  test('horizontal group row virtualizes 30 cards to a bounded DOM window and updates on scroll', () => {
    const items = Array.from({ length: 30 }, (_, index) =>
      makeItem(index + 1, 'gpt-pro')
    )

    const { container } = render(
      <IQCheckGroupRow
        groupName='gpt-pro'
        items={items}
        isAdmin={false}
        rowIndex={0}
        onPreview={vi.fn()}
      />
    )

    expect(screen.getByText('30 results')).toBeInTheDocument()

    // With 1200px viewport and 360px+16px cards + overscan=1, only a small slice mounts.
    const initialCards = container.querySelectorAll('article')
    expect(initialCards.length).toBeGreaterThanOrEqual(4)
    expect(initialCards.length).toBeLessThan(10)
    expect(screen.getByText('model-1')).toBeInTheDocument()
    expect(screen.queryByText('model-20')).toBeNull()

    // Scroll track to item #15 (~15 * 376 = 5640px); early cards unmount and later cards mount.
    const track = container.querySelector(
      '[data-slot="iq-check-group-track"]'
    ) as HTMLDivElement
    expect(track).not.toBeNull()
    track.scrollLeft = 15 * 376
    fireEvent.scroll(track)

    expect(screen.queryByText('model-1')).toBeNull()
    expect(screen.getByText('model-16')).toBeInTheDocument()
    expect(container.querySelectorAll('article').length).toBeLessThan(10)
  })

  test('horizontal group row restores initial scroll offset when remounted', () => {
    const items = Array.from({ length: 25 }, (_, index) =>
      makeItem(index + 1, 'gpt-pro')
    )
    const getInitialScrollLeft = vi.fn(() => 12 * 376)

    const { container } = render(
      <IQCheckGroupRow
        groupName='gpt-pro'
        items={items}
        isAdmin={false}
        rowIndex={0}
        getInitialScrollLeft={getInitialScrollLeft}
        onPreview={vi.fn()}
      />
    )

    const track = container.querySelector(
      '[data-slot="iq-check-group-track"]'
    ) as HTMLDivElement
    expect(getInitialScrollLeft).toHaveBeenCalledWith('gpt-pro')
    expect(track.scrollLeft).toBe(12 * 376)
    expect(screen.queryByText('model-1')).toBeNull()
    expect(screen.getByText('model-13')).toBeInTheDocument()
  })

  test('vertical list virtualizes 20 group rows and applies content-visibility only below the fold', async () => {
    const items = Array.from({ length: 20 }, (_, index) =>
      makeItem(index + 1, `group-${String(index + 1).padStart(2, '0')}`)
    )
    const now = Math.floor(Date.now() / 1000)

    iqCheckApiMocks.getIQCheckResults.mockResolvedValue({
      items,
      total: items.length,
      page: 1,
      page_size: 60,
      window_hours: 24,
      retention_days: 1,
      groups: items.map((item) => ({ group: item.group_name })),
      summary: {
        enabled: true,
        interval_minutes: 360,
        target_count: 20,
        prompt: 'Draw a pelican',
        last_run_at: now - 60,
        active_task: null,
      },
    })

    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    })

    const { container } = render(
      <QueryClientProvider client={queryClient}>
        <IQCheck />
      </QueryClientProvider>
    )

    expect(
      await screen.findByRole('region', { name: 'group-01' })
    ).toBeInTheDocument()

    // With 900px viewport and ~398px+24px rows + overscan=1, far fewer than 20 rows mount.
    const renderedRows = container.querySelectorAll(
      '[data-slot="iq-check-group-row"]'
    )
    expect(renderedRows.length).toBeGreaterThanOrEqual(3)
    expect(renderedRows.length).toBeLessThan(8)
    expect(screen.queryByRole('region', { name: 'group-18' })).toBeNull()

    // Above-the-fold rows use containment without content-visibility:auto; below-fold rows use it.
    expect(renderedRows[0]?.className).toContain('[contain:layout_style_paint]')
    expect(renderedRows[0]?.className).not.toContain(
      '[content-visibility:auto]'
    )
    expect(renderedRows[2]?.className).toContain('[content-visibility:auto]')
    expect(renderedRows[2]?.className).toContain('[contain-intrinsic-size:')
  })

  test('card defers iframe mount during rapid scroll and unmounts iframe when scrolled off-screen', () => {
    vi.useFakeTimers()
    Object.defineProperty(globalThis, 'IntersectionObserver', {
      configurable: true,
      writable: true,
      value: ControllableIntersectionObserver,
    })

    const item = makeItem(42, 'gpt-pro')
    const { container } = render(
      <IQCheckCard item={item} isAdmin={false} onPreview={vi.fn()} />
    )

    expect(ControllableIntersectionObserver.instances).toHaveLength(1)
    const observer = ControllableIntersectionObserver.instances[0]
    const observedElement = [...observer.observed][0]
    expect(observedElement).toBeDefined()

    // Initially off-screen: placeholder shown, no iframe mounted.
    expect(container.querySelector('iframe')).toBeNull()
    expect(
      container.querySelector('[data-slot="iq-check-preview-placeholder"]')
    ).not.toBeNull()

    // Rapid scroll-past (< settle window): never mounts an iframe.
    act(() => {
      observer.emit(observedElement, true)
      vi.advanceTimersByTime(IQ_CHECK_IFRAME_SCROLL_SETTLE_MS - 20)
      observer.emit(observedElement, false)
      vi.advanceTimersByTime(IQ_CHECK_IFRAME_SCROLL_SETTLE_MS + 50)
    })
    expect(container.querySelector('iframe')).toBeNull()

    // Stays in view past settle delay: sandboxed iframe mounts.
    act(() => {
      observer.emit(observedElement, true)
      vi.advanceTimersByTime(IQ_CHECK_IFRAME_SCROLL_SETTLE_MS)
    })
    const iframe = container.querySelector('iframe')
    expect(iframe).not.toBeNull()
    expect(iframe?.getAttribute('sandbox')).toBe('allow-scripts')
    expect(iframe?.getAttribute('srcdoc')).toContain('Card 42')

    // Leaves viewport past off-screen grace period: iframe unmounts to release resources.
    act(() => {
      observer.emit(observedElement, false)
      vi.advanceTimersByTime(IQ_CHECK_IFRAME_OFFSCREEN_UNMOUNT_MS - 50)
    })
    expect(container.querySelector('iframe')).not.toBeNull()

    act(() => {
      vi.advanceTimersByTime(50)
    })
    expect(container.querySelector('iframe')).toBeNull()
    expect(
      container.querySelector('[data-slot="iq-check-preview-placeholder"]')
    ).not.toBeNull()
  })

  test('initial above-the-fold priority slot 0 mounts iframe immediately upon intersection', () => {
    vi.useFakeTimers()
    Object.defineProperty(globalThis, 'IntersectionObserver', {
      configurable: true,
      writable: true,
      value: ControllableIntersectionObserver,
    })

    const item = makeItem(7, 'gpt-pro')
    const { container } = render(
      <IQCheckCard
        item={item}
        isAdmin={false}
        prioritySlot={0}
        onPreview={vi.fn()}
      />
    )

    const observer = ControllableIntersectionObserver.instances[0]
    const observedElement = [...observer.observed][0]

    act(() => {
      observer.emit(observedElement, true)
    })

    expect(container.querySelector('iframe')).not.toBeNull()
  })
})
