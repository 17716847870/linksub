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
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'

import type { StudioPlazaResponse } from '@/features/studio/types'

import { VideoPlaza } from '../index'

const plazaApiMocks = vi.hoisted(() => ({
  getStudioPlazaVideos: vi.fn<() => Promise<StudioPlazaResponse>>(),
  unshareStudioPlazaVideo: vi.fn<(id: number) => Promise<void>>(),
}))

vi.mock('@tanstack/react-router', () => ({
  Link: (props: { children?: React.ReactNode; to: string }) => (
    <a href={props.to}>{props.children}</a>
  ),
}))

vi.mock('@/features/studio/api', () => plazaApiMocks)

function renderVideoPlaza() {
  const queryClient = new QueryClient({
    defaultOptions: {
      queries: { retry: false },
    },
  })
  return render(
    <QueryClientProvider client={queryClient}>
      <VideoPlaza />
    </QueryClientProvider>
  )
}

describe('VideoPlaza', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    plazaApiMocks.unshareStudioPlazaVideo.mockResolvedValue()
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  test('renders 7-day retention and Studio-only notice without any file upload control', async () => {
    plazaApiMocks.getStudioPlazaVideos.mockResolvedValue({
      items: [],
      total: 0,
      models: [],
      retention_days: 7,
    })

    const { container } = renderVideoPlaza()

    expect(await screen.findByText('No shared videos yet')).toBeInTheDocument()
    expect(
      screen.getByText(
        'Only videos generated in this site’s Studio can be shared here (uploads and images are not supported). All shared videos are kept for 7 days and automatically deleted upon expiration.'
      )
    ).toBeInTheDocument()
    expect(container.querySelector('input[type="file"]')).toBeNull()
  })

  test('renders shared videos and lets owner unshare from Video Plaza', async () => {
    const user = userEvent.setup()
    const now = Math.floor(Date.now() / 1000)
    plazaApiMocks.getStudioPlazaVideos.mockResolvedValue({
      items: [
        {
          id: 55,
          mode: 'text_to_video',
          model: 'muse-video',
          vendor: 'Muse',
          prompt: 'Lanterns drifting over a quiet river at night',
          params: { duration: '5s' },
          video_url: '/api/studio/plaza/55/content',
          author_name: 'Alice Creator',
          is_owner: true,
          can_unshare: true,
          shared_at: now - 3600,
          created_at: now - 3600,
          expires_at: now + 6 * 86400,
        },
      ],
      total: 1,
      models: ['muse-video'],
      retention_days: 7,
    })

    renderVideoPlaza()

    expect(
      await screen.findByText('Lanterns drifting over a quiet river at night')
    ).toBeInTheDocument()
    expect(screen.getByText('Alice Creator')).toBeInTheDocument()
    expect(
      screen.getByRole('link', { name: 'Try in Studio' })
    ).toBeInTheDocument()

    await user.click(
      screen.getByRole('button', { name: 'Unshare from Video Plaza' })
    )
    await user.click(screen.getByRole('button', { name: 'Unshare' }))

    await waitFor(() =>
      expect(plazaApiMocks.unshareStudioPlazaVideo).toHaveBeenCalledWith(55)
    )
  })

  test('defers offscreen video loading via IntersectionObserver and enforces single active playback', async () => {
    const user = userEvent.setup()
    const observerCallbacks: Array<{
      cb: IntersectionObserverCallback
      elements: Element[]
    }> = []

    class MockIntersectionObserver implements IntersectionObserver {
      readonly root = null
      readonly rootMargin = '200px 0px'
      readonly thresholds = [0]
      private record: { cb: IntersectionObserverCallback; elements: Element[] }

      constructor(cb: IntersectionObserverCallback) {
        this.record = { cb, elements: [] }
        observerCallbacks.push(this.record)
      }

      observe(el: Element): void {
        this.record.elements.push(el)
      }

      unobserve(): void {}
      disconnect(): void {}
      takeRecords(): IntersectionObserverEntry[] {
        return []
      }
    }

    vi.stubGlobal('IntersectionObserver', MockIntersectionObserver)

    const now = Math.floor(Date.now() / 1000)
    plazaApiMocks.getStudioPlazaVideos.mockResolvedValue({
      items: [1, 2, 3, 4].map((id) => ({
        id,
        mode: 'text_to_video',
        model: 'muse-video',
        vendor: 'Muse',
        prompt: `Shared clip #${id}`,
        params: { duration: '6s' },
        video_url: `/api/studio/plaza/${id}/content?exp=1800000000&sig=test`,
        author_name: 'Alice Creator',
        is_owner: false,
        can_unshare: false,
        shared_at: now - id * 60,
        created_at: now - id * 60,
        expires_at: now + 6 * 86400,
      })),
      total: 4,
      models: ['muse-video'],
      retention_days: 7,
    })

    const { container } = renderVideoPlaza()
    expect(await screen.findByText('Shared clip #4')).toBeInTheDocument()

    const videos = [...container.querySelectorAll('video')]
    expect(videos).toHaveLength(4)

    // First 3 above-the-fold videos load metadata eagerly without loading="lazy".
    for (let i = 0; i < 3; i++) {
      expect(videos[i].getAttribute('loading')).toBeNull()
      expect(videos[i].getAttribute('preload')).toBe('metadata')
      expect(videos[i].getAttribute('src')).toBe(
        `/api/studio/plaza/${i + 1}/content?exp=1800000000&sig=test`
      )
    }

    // 4th offscreen video sets loading="lazy" and defers src/preload until entering viewport.
    expect(videos[3].getAttribute('loading')).toBe('lazy')
    expect(videos[3].getAttribute('preload')).toBe('none')
    expect(videos[3].getAttribute('src')).toBeNull()

    // Once the 4th card enters the viewport, src and preload="metadata" activate.
    act(() => {
      for (const record of observerCallbacks) {
        for (const el of record.elements) {
          record.cb(
            [{ isIntersecting: true, target: el } as IntersectionObserverEntry],
            {} as IntersectionObserver
          )
        }
      }
    })
    expect(videos[3].getAttribute('preload')).toBe('metadata')
    expect(videos[3].getAttribute('src')).toBe(
      '/api/studio/plaza/4/content?exp=1800000000&sig=test'
    )

    // Playing video 2 pauses video 1; opening preview pauses video 2 and uses preload="auto".
    const pauseFirst = vi.spyOn(videos[0], 'pause').mockImplementation(() => {})
    const pauseSecond = vi
      .spyOn(videos[1], 'pause')
      .mockImplementation(() => {})
    fireEvent.play(videos[0])
    fireEvent.play(videos[1])
    expect(pauseFirst).toHaveBeenCalledTimes(1)

    const previewButtons = screen.getAllByRole('button', { name: 'Preview' })
    await user.click(previewButtons[0])
    expect(pauseSecond).toHaveBeenCalledTimes(1)

    const dialogVideos = [...document.querySelectorAll('video')]
    expect(dialogVideos.some((v) => v.getAttribute('preload') === 'auto')).toBe(
      true
    )
  })
})
