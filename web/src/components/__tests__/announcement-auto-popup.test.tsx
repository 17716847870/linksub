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
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  Outlet,
  RouterProvider,
} from '@tanstack/react-router'
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { AnnouncementAutoPopup } from '@/components/announcement-auto-popup'
import * as apiModule from '@/lib/api'
import { useNotificationStore } from '@/stores/notification-store'

let queryClient: QueryClient

function resetStores() {
  localStorage.clear()
  useNotificationStore.setState({
    lastReadNotice: '',
    readAnnouncementKeys: [],
    closedUntilDate: null,
  })
}

async function renderPopupAt(pathname: string) {
  const rootRoute = createRootRoute({
    component: () => (
      <>
        <Outlet />
        <AnnouncementAutoPopup />
      </>
    ),
  })
  const catchAllRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: '$',
    component: () => <div>Page content</div>,
  })
  const indexRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: '/',
    component: () => <div>Home content</div>,
  })
  const router = createRouter({
    routeTree: rootRoute.addChildren([indexRoute, catchAllRoute]),
    history: createMemoryHistory({ initialEntries: [pathname] }),
  })

  await act(async () => {
    await router.load()
    render(
      <QueryClientProvider client={queryClient}>
        <RouterProvider router={router} />
      </QueryClientProvider>
    )
  })
}

beforeEach(() => {
  resetStores()
  if (typeof Element !== 'undefined' && !Element.prototype.getAnimations) {
    Element.prototype.getAnimations = () => []
  }
  window.scrollTo = vi.fn()
  queryClient = new QueryClient({
    defaultOptions: {
      queries: { retry: false, staleTime: 0 },
    },
  })
})

afterEach(() => {
  cleanup()
  queryClient.clear()
  vi.restoreAllMocks()
  resetStores()
})

describe('AnnouncementAutoPopup', () => {
  it('pops up automatically on page entry for an unread announcement and remembers dismissal', async () => {
    vi.spyOn(apiModule, 'getNotice').mockResolvedValue({
      success: true,
      data: '',
      message: '',
    })
    vi.spyOn(apiModule, 'getStatus').mockResolvedValue({
      announcements_enabled: true,
      announcements: [
        {
          id: 1,
          title: 'Ultrafast 涨价通知',
          content: '0.19 -> 0.22',
          publishDate: '2026-12-09T10:14:40Z',
          type: 'ongoing',
          popup: true,
        },
      ],
    })

    await renderPopupAt('/dashboard')

    await waitFor(() => {
      expect(screen.getByText('Ultrafast 涨价通知')).toBeVisible()
    })
    expect(screen.getByText('0.19 -> 0.22')).toBeVisible()
    expect(screen.getByText('Unread')).toBeVisible()

    fireEvent.click(screen.getByRole('button', { name: 'Got it' }))

    await waitFor(() => {
      expect(screen.queryByText('Ultrafast 涨价通知')).not.toBeInTheDocument()
    })
    expect(useNotificationStore.getState().readAnnouncementKeys).toHaveLength(1)

    // Re-mounting after dismissal should not pop up the same announcement again.
    cleanup()
    await renderPopupAt('/dashboard')
    await waitFor(() => {
      expect(screen.getByText('Page content')).toBeVisible()
    })
    expect(screen.queryByText('Ultrafast 涨价通知')).not.toBeInTheDocument()
  })

  it('re-triggers popup when an announcement with the same id is updated', async () => {
    vi.spyOn(apiModule, 'getNotice').mockResolvedValue({
      success: true,
      data: '',
      message: '',
    })
    const statusSpy = vi.spyOn(apiModule, 'getStatus').mockResolvedValue({
      announcements_enabled: true,
      announcements: [
        {
          id: 1,
          title: 'Notice v1',
          content: 'Original body',
          publishDate: '2026-12-09T10:14:40Z',
          type: 'default',
          popup: true,
        },
      ],
    })

    await renderPopupAt('/dashboard')
    await waitFor(() => {
      expect(screen.getByText('Notice v1')).toBeVisible()
    })
    fireEvent.click(screen.getByRole('button', { name: 'Got it' }))
    await waitFor(() => {
      expect(screen.queryByText('Notice v1')).not.toBeInTheDocument()
    })

    cleanup()
    queryClient.clear()
    statusSpy.mockResolvedValue({
      announcements_enabled: true,
      announcements: [
        {
          id: 1,
          title: 'Notice v2',
          content: 'Updated body',
          publishDate: '2026-12-09T10:14:40Z',
          type: 'default',
          popup: true,
        },
      ],
    })

    await renderPopupAt('/dashboard')
    await waitFor(() => {
      expect(screen.getByText('Notice v2')).toBeVisible()
    })
    expect(screen.getByText('Updated body')).toBeVisible()
  })

  it('skips announcements with popup disabled', async () => {
    vi.spyOn(apiModule, 'getStatus').mockResolvedValue({
      announcements_enabled: true,
      announcements: [
        {
          id: 2,
          title: 'Silent timeline entry',
          content: 'Should not auto-popup',
          publishDate: '2026-12-10T10:00:00Z',
          type: 'default',
          popup: false,
        },
      ],
    })

    await renderPopupAt('/')

    await waitFor(() => {
      expect(screen.getByText('Home content')).toBeVisible()
    })
    expect(screen.queryByText('Silent timeline entry')).not.toBeInTheDocument()
  })

  it('supports paginating multiple unread announcements and marking all read', async () => {
    vi.spyOn(apiModule, 'getNotice').mockResolvedValue({
      success: true,
      data: '',
      message: '',
    })
    vi.spyOn(apiModule, 'getStatus').mockResolvedValue({
      announcements_enabled: true,
      announcements: [
        {
          id: 10,
          title: 'First Announcement',
          content: 'First body',
          publishDate: '2026-12-17T10:00:00Z',
          type: 'warning',
        },
        {
          id: 9,
          title: 'Second Announcement',
          content: 'Second body',
          publishDate: '2026-12-16T10:00:00Z',
          type: 'success',
        },
      ],
    })

    await renderPopupAt('/dashboard')

    await waitFor(() => {
      expect(screen.getByText('First Announcement')).toBeVisible()
    })
    expect(screen.getByText('1 / 2')).toBeVisible()

    fireEvent.click(screen.getByText('Next'))
    await waitFor(() => {
      expect(screen.getByText('Second Announcement')).toBeVisible()
    })
    expect(screen.getByText('2 / 2')).toBeVisible()

    fireEvent.click(screen.getByRole('button', { name: 'Got it' }))
    await waitFor(() => {
      expect(screen.queryByText('Second Announcement')).not.toBeInTheDocument()
    })
    expect(useNotificationStore.getState().readAnnouncementKeys).toHaveLength(2)
  })

  it('does not interrupt sign-in routes', async () => {
    vi.spyOn(apiModule, 'getNotice').mockResolvedValue({
      success: true,
      data: 'Maintenance notice',
      message: '',
    })
    vi.spyOn(apiModule, 'getStatus').mockResolvedValue({
      announcements_enabled: true,
      announcements: [
        {
          id: 1,
          title: 'Should stay hidden on sign-in',
          content: 'Body',
          publishDate: '2026-12-17T10:00:00Z',
          type: 'default',
        },
      ],
    })

    await renderPopupAt('/sign-in')
    await waitFor(() => {
      expect(screen.getByText('Page content')).toBeVisible()
    })
    expect(
      screen.queryByText('Should stay hidden on sign-in')
    ).not.toBeInTheDocument()
  })
})
