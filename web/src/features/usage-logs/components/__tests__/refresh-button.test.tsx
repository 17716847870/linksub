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
  RouterProvider,
} from '@tanstack/react-router'
import { getCoreRowModel, useReactTable } from '@tanstack/react-table'
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { api } from '@/lib/api'

import { CommonLogsFilterBar } from '../common-logs-filter-bar'
import { TaskLogsFilterBar } from '../task-logs-filter-bar'
import { UsageLogsProvider } from '../usage-logs-provider'

function CommonFilterFixture() {
  const table = useReactTable({
    data: [],
    columns: [],
    getCoreRowModel: getCoreRowModel(),
  })
  return (
    <UsageLogsProvider>
      <CommonLogsFilterBar table={table} />
    </UsageLogsProvider>
  )
}

function TaskFilterFixture() {
  const table = useReactTable({
    data: [],
    columns: [],
    getCoreRowModel: getCoreRowModel(),
  })
  return (
    <UsageLogsProvider>
      <TaskLogsFilterBar table={table} logCategory='task' />
    </UsageLogsProvider>
  )
}

async function renderCommonLogs(initialEntry: string) {
  vi.spyOn(api, 'get').mockImplementation(async (url) => ({
    data: {
      success: true,
      data: url === '/api/user/self/groups' ? {} : { quota: 0, rpm: 0, tpm: 0 },
    },
  }))
  const root = createRootRoute()
  const auth = createRoute({ getParentRoute: () => root, id: '_authenticated' })
  const logs = createRoute({
    getParentRoute: () => auth,
    path: '/usage-logs/$section',
    component: CommonFilterFixture,
    validateSearch: (search: Record<string, unknown>) => search,
  })
  const router = createRouter({
    routeTree: root.addChildren([auth.addChildren([logs])]),
    history: createMemoryHistory({ initialEntries: [initialEntry] }),
  })
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  const invalidateSpy = vi.spyOn(queryClient, 'invalidateQueries')

  render(
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={router} />
    </QueryClientProvider>
  )

  await screen.findByRole('button', { name: 'Refresh' })
  return { router, invalidateSpy }
}

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  vi.useRealTimers()
})

describe('Usage logs refresh button', () => {
  it('clears URL query params (startTime, endTime, type, page, filters), resets draft state, and invalidates logs & stats', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date(2026, 11, 18, 17, 10, 0))

    const { router, invalidateSpy } = await renderCommonLogs(
      '/usage-logs/common?startTime=1797523200000&endTime=1797587132338&type=%5B%220%22%5D&page=1&model=gpt-5'
    )
    const user = userEvent.setup()

    expect(screen.getByPlaceholderText('Model Name')).toHaveValue('gpt-5')
    expect(router.state.location.searchStr).not.toBe('')

    const refreshButton = screen.getByRole('button', { name: 'Refresh' })
    await waitFor(() => expect(refreshButton).toBeEnabled())
    await user.click(refreshButton)

    await waitFor(() => {
      expect(router.state.location.search).toEqual({})
      expect(router.state.location.searchStr).toBe('')
    })

    expect(screen.getByPlaceholderText('Model Name')).toHaveValue('')
    expect(
      screen.getByRole('button', {
        name: '2026-12-18 00:00:00 ~ 2026-12-18 18:10:00',
      })
    ).toBeVisible()
    expect(invalidateSpy).toHaveBeenCalledWith({ queryKey: ['logs'] })
    expect(invalidateSpy).toHaveBeenCalledWith({
      queryKey: ['usage-logs-stats'],
    })
  })

  it('refreshes the displayed default end time and refetches even when URL already has no query params', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date(2026, 11, 18, 16, 0, 0))

    const { router, invalidateSpy } =
      await renderCommonLogs('/usage-logs/common')
    const user = userEvent.setup()

    expect(
      screen.getByRole('button', {
        name: '2026-12-18 00:00:00 ~ 2026-12-18 17:00:00',
      })
    ).toBeVisible()

    // Time advances by 25 minutes while user stays on clean URL
    vi.setSystemTime(new Date(2026, 11, 18, 16, 25, 0))
    const refreshButton = screen.getByRole('button', { name: 'Refresh' })
    await waitFor(() => expect(refreshButton).toBeEnabled())
    await user.click(refreshButton)

    await waitFor(() => {
      expect(
        screen.getByRole('button', {
          name: '2026-12-18 00:00:00 ~ 2026-12-18 17:25:00',
        })
      ).toBeVisible()
    })
    expect(router.state.location.search).toEqual({})
    expect(invalidateSpy).toHaveBeenCalledWith({ queryKey: ['logs'] })
    expect(invalidateSpy).toHaveBeenCalledWith({
      queryKey: ['usage-logs-stats'],
    })
  })

  it('clears URL query params and invalidates logs on TaskLogsFilterBar refresh', async () => {
    const root = createRootRoute()
    const auth = createRoute({
      getParentRoute: () => root,
      id: '_authenticated',
    })
    const logs = createRoute({
      getParentRoute: () => auth,
      path: '/usage-logs/$section',
      component: TaskFilterFixture,
      validateSearch: (search: Record<string, unknown>) => search,
    })
    const router = createRouter({
      routeTree: root.addChildren([auth.addChildren([logs])]),
      history: createMemoryHistory({
        initialEntries: [
          '/usage-logs/task?startTime=1797523200000&endTime=1797587132338&filter=task_123&page=2',
        ],
      }),
    })
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    })
    const invalidateSpy = vi.spyOn(queryClient, 'invalidateQueries')

    render(
      <QueryClientProvider client={queryClient}>
        <RouterProvider router={router} />
      </QueryClientProvider>
    )

    const refreshButton = await screen.findByRole('button', { name: 'Refresh' })
    await userEvent.click(refreshButton)

    await waitFor(() => {
      expect(router.state.location.search).toEqual({})
      expect(router.state.location.searchStr).toBe('')
    })
    expect(invalidateSpy).toHaveBeenCalledWith({ queryKey: ['logs'] })
  })
})
