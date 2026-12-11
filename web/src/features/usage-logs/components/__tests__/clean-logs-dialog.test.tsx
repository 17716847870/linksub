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
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'

import { api } from '@/lib/api'
import { ROLE } from '@/lib/roles'
import { useAuthStore } from '@/stores/auth-store'

import { CleanLogsDialog } from '../dialogs/clean-logs-dialog'
import { UsageLogsProvider } from '../usage-logs-provider'

function renderCleanLogsDialog(role: number) {
  useAuthStore.setState((state) => ({
    auth: {
      ...state.auth,
      user: { id: 1, username: 'root', role },
      accessToken: 'test-token',
      accessExpiresAt: Math.floor(Date.now() / 1000) + 3600,
    },
  }))
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  })
  render(
    <QueryClientProvider client={queryClient}>
      <UsageLogsProvider>
        <CleanLogsDialog />
      </UsageLogsProvider>
    </QueryClientProvider>
  )
}

beforeEach(() => {
  vi.spyOn(api, 'get').mockImplementation(async (url) => {
    if (url === '/api/option/') {
      return {
        data: {
          success: true,
          data: [
            { key: 'log_setting.auto_clean_enabled', value: 'false' },
            { key: 'log_setting.retention_days', value: '7' },
          ],
        },
      }
    }
    return { data: { success: true, data: null } }
  })
  vi.spyOn(api, 'put').mockResolvedValue({ data: { success: true } })
  vi.spyOn(api, 'post').mockResolvedValue({
    data: {
      success: true,
      data: {
        task_id: 'systask_usage_clean',
        status: 'running',
        state: { total: 100, processed: 20, progress: 20, remaining: 80 },
      },
    },
  })
})

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  useAuthStore.getState().auth.reset()
})

test('non-root users do not see the Clean logs button on usage logs', () => {
  renderCleanLogsDialog(ROLE.ADMIN)
  expect(
    screen.queryByRole('button', { name: 'Clean logs' })
  ).not.toBeInTheDocument()
})

test('root user can open Clean logs dialog, start manual cleanup, and save auto-cleanup settings', async () => {
  const user = userEvent.setup()
  renderCleanLogsDialog(ROLE.SUPER_ADMIN)

  await user.click(screen.getByRole('button', { name: 'Clean logs' }))

  const dialog = await screen.findByRole('dialog')
  const autoSwitch = await within(dialog).findByRole('switch', {
    name: 'Automatically clean expired logs',
  })
  await waitFor(() => expect(autoSwitch).not.toBeDisabled())
  expect(autoSwitch).toHaveAttribute('aria-checked', 'false')

  const retentionInput = within(dialog).getByRole('spinbutton', {
    name: 'Log retention (days)',
  })
  expect(retentionInput).toHaveValue(7)

  await user.click(autoSwitch)
  await user.click(
    within(dialog).getByRole('button', { name: 'Save auto-cleanup settings' })
  )

  await waitFor(() =>
    expect(api.put).toHaveBeenCalledWith('/api/option/', {
      key: 'log_setting.auto_clean_enabled',
      value: true,
    })
  )

  await user.click(within(dialog).getByRole('button', { name: 'Clean logs' }))
  await user.click(
    within(await screen.findByRole('alertdialog')).getByRole('button', {
      name: 'Delete logs',
    })
  )

  await waitFor(() =>
    expect(api.post).toHaveBeenCalledWith(
      '/api/system-task/log-cleanup',
      null,
      { params: { target_timestamp: expect.any(Number) } }
    )
  )
})

test('invalid retention days in Clean logs dialog blocks saving', async () => {
  const user = userEvent.setup()
  renderCleanLogsDialog(ROLE.SUPER_ADMIN)

  await user.click(screen.getByRole('button', { name: 'Clean logs' }))
  const dialog = await screen.findByRole('dialog')
  const retentionInput = await within(dialog).findByRole('spinbutton', {
    name: 'Log retention (days)',
  })
  await waitFor(() => expect(retentionInput).not.toBeDisabled())

  fireEvent.change(retentionInput, { target: { value: '0' } })
  await user.click(
    within(dialog).getByRole('button', { name: 'Save auto-cleanup settings' })
  )

  await waitFor(() =>
    expect(retentionInput).toHaveAttribute('aria-invalid', 'true')
  )
  expect(api.put).not.toHaveBeenCalled()
})
