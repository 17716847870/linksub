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
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'

import { ROLE } from '@/lib/roles'
import { useAuthStore } from '@/stores/auth-store'

import { IQCheck } from '../index'
import type {
  IQCheckConfig,
  IQCheckConfigResponse,
  IQCheckResultsResponse,
  IQCheckRunResponse,
} from '../types'

const iqCheckApiMocks = vi.hoisted(() => ({
  getIQCheckResults:
    vi.fn<
      (params: {
        hours?: number
        channelId?: number | 'all'
        keyword?: string
        includeFailed?: boolean
        page?: number
        pageSize?: number
      }) => Promise<IQCheckResultsResponse>
    >(),
  getIQCheckConfig: vi.fn<() => Promise<IQCheckConfigResponse>>(),
  updateIQCheckConfig:
    vi.fn<
      (payload: {
        enabled: boolean
        interval_minutes: number
        prompt: string
        targets: Array<{ channel_id: number; model?: string }>
      }) => Promise<IQCheckConfig>
    >(),
  triggerIQCheckRun: vi.fn<() => Promise<IQCheckRunResponse>>(),
  deleteIQCheckResult: vi.fn<(id: number) => Promise<void>>(),
}))

vi.mock('../api', () => iqCheckApiMocks)

function setMockUserRole(role: number) {
  useAuthStore.setState({
    auth: {
      ...useAuthStore.getState().auth,
      user: {
        id: 1,
        username: role >= ROLE.ADMIN ? 'admin' : 'member',
        display_name: role >= ROLE.ADMIN ? 'Admin' : 'Member',
        role,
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
}

function buildResultsResponse(
  overrides: Partial<IQCheckResultsResponse> = {}
): IQCheckResultsResponse {
  const now = Math.floor(Date.now() / 1000)
  return {
    items: [
      {
        id: 101,
        run_id: 'iqrun_1',
        channel_id: 7,
        channel_name: 'OpenAI Primary',
        model: 'gpt-4o',
        prompt: 'Draw a pelican riding a bicycle in HTML',
        status: 'succeeded',
        html_content:
          '<!DOCTYPE html><html><body><h1>Pelican</h1></body></html>',
        duration_ms: 2450,
        created_at: now - 1200,
        expires_at: now + 47 * 3600,
      },
    ],
    total: 1,
    page: 1,
    page_size: 24,
    window_hours: 24,
    retention_days: 2,
    channels: [{ channel_id: 7, channel_name: 'OpenAI Primary' }],
    summary: {
      enabled: true,
      interval_minutes: 360,
      target_count: 1,
      prompt: 'Draw a pelican riding a bicycle in HTML',
      last_run_at: now - 1200,
      active_task: null,
    },
    ...overrides,
  }
}

function renderIQCheck() {
  const queryClient = new QueryClient({
    defaultOptions: {
      queries: { retry: false },
    },
  })
  return render(
    <QueryClientProvider client={queryClient}>
      <IQCheck />
    </QueryClientProvider>
  )
}

describe('IQCheck page', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    iqCheckApiMocks.deleteIQCheckResult.mockResolvedValue()
    iqCheckApiMocks.triggerIQCheckRun.mockResolvedValue({
      task_id: 'systask_1',
      status: 'pending',
    })
    iqCheckApiMocks.updateIQCheckConfig.mockResolvedValue({
      enabled: true,
      interval_minutes: 360,
      prompt: 'Draw a clock',
      targets: [{ channel_id: 7, model: 'gpt-4o' }],
      updated_at: Math.floor(Date.now() / 1000),
    })
  })

  afterEach(() => {
    useAuthStore.setState({
      auth: {
        ...useAuthStore.getState().auth,
        user: null,
        accessToken: '',
      },
    })
  })

  test('regular user sees sandboxed HTML cards without admin controls and can switch time window and inspect source', async () => {
    const user = userEvent.setup()
    setMockUserRole(ROLE.USER)
    iqCheckApiMocks.getIQCheckResults.mockResolvedValue(buildResultsResponse())

    const { container } = renderIQCheck()

    expect(await screen.findByText('OpenAI Primary')).toBeInTheDocument()
    expect(screen.getByText('gpt-4o')).toBeInTheDocument()
    expect(
      screen.getByText('Kept for 2 days · Auto-delete')
    ).toBeInTheDocument()

    // Admin actions must not be shown to non-admin users.
    expect(screen.queryByRole('button', { name: 'Settings' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Run Now' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Show failed' })).toBeNull()
    expect(
      screen.queryByRole('button', { name: 'Delete IQ check result' })
    ).toBeNull()

    // Card iframe must be strictly sandboxed without allow-same-origin.
    const iframe = container.querySelector('iframe')
    expect(iframe).not.toBeNull()
    expect(iframe?.getAttribute('sandbox')).toBe('allow-scripts')
    expect(iframe?.getAttribute('referrerpolicy')).toBe('no-referrer')
    expect(iframe?.getAttribute('srcdoc')).toContain(
      'http-equiv="Content-Security-Policy"'
    )

    // Default query uses Last 24 hours; switching to Last 48 hours re-queries with hours=48.
    expect(iqCheckApiMocks.getIQCheckResults).toHaveBeenCalledWith(
      expect.objectContaining({ hours: 24, includeFailed: false })
    )
    await user.click(screen.getByRole('button', { name: 'Last 48 hours' }))
    await waitFor(() =>
      expect(iqCheckApiMocks.getIQCheckResults).toHaveBeenLastCalledWith(
        expect.objectContaining({ hours: 48, includeFailed: false })
      )
    )

    // Open full preview modal and inspect HTML source tab.
    await user.click(screen.getByRole('button', { name: 'Full preview' }))
    expect(
      await screen.findByRole('tab', { name: 'HTML source' })
    ).toBeInTheDocument()
    await user.click(screen.getByRole('tab', { name: 'HTML source' }))
    expect(
      await screen.findByText(
        '<!DOCTYPE html><html><body><h1>Pelican</h1></body></html>'
      )
    ).toBeInTheDocument()
  })

  test('admin can trigger a manual run, configure scheduled targets, and delete a result', async () => {
    const user = userEvent.setup()
    setMockUserRole(ROLE.ADMIN)
    iqCheckApiMocks.getIQCheckResults.mockResolvedValue(buildResultsResponse())
    iqCheckApiMocks.getIQCheckConfig.mockResolvedValue({
      config: {
        enabled: false,
        interval_minutes: 360,
        prompt: '',
        targets: [],
        updated_at: 0,
      },
      active_task: null,
      available_channels: [
        {
          id: 7,
          name: 'OpenAI Primary',
          type: 1,
          status: 1,
          test_model: 'gpt-4o',
          models: ['gpt-4o', 'gpt-4o-mini'],
          group: 'default',
        },
      ],
      retention_days: 2,
    })

    renderIQCheck()

    expect(await screen.findByText('OpenAI Primary')).toBeInTheDocument()

    // Trigger immediate check.
    await user.click(screen.getByRole('button', { name: 'Run Now' }))
    await waitFor(() =>
      expect(iqCheckApiMocks.triggerIQCheckRun).toHaveBeenCalledTimes(1)
    )

    // Open settings dialog, fill example prompt, select channel, and save.
    await user.click(screen.getByRole('button', { name: 'Settings' }))
    expect(await screen.findByText('IQ Check Settings')).toBeInTheDocument()

    await user.click(
      screen.getByRole('button', { name: 'Fill example prompt' })
    )
    await user.click(screen.getByRole('checkbox'))
    await user.click(screen.getByRole('button', { name: 'Save' }))

    await waitFor(() =>
      expect(iqCheckApiMocks.updateIQCheckConfig).toHaveBeenCalledWith(
        expect.objectContaining({
          interval_minutes: 360,
          targets: [{ channel_id: 7, model: '' }],
        })
      )
    )

    // Delete result via confirmation dialog.
    await user.click(
      screen.getByRole('button', { name: 'Delete IQ check result' })
    )
    await user.click(screen.getByRole('button', { name: 'Delete' }))
    await waitFor(() =>
      expect(iqCheckApiMocks.deleteIQCheckResult).toHaveBeenCalledWith(101)
    )
  })

  test('renders error state with retry action when loading results fails', async () => {
    const user = userEvent.setup()
    setMockUserRole(ROLE.USER)
    iqCheckApiMocks.getIQCheckResults
      .mockRejectedValueOnce(new Error('network error'))
      .mockResolvedValueOnce(
        buildResultsResponse({ items: [], total: 0, channels: [] })
      )

    renderIQCheck()

    expect(
      await screen.findByText('Failed to load IQ check results')
    ).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Retry' }))
    expect(
      await screen.findByText('No IQ check results yet')
    ).toBeInTheDocument()
  })
})
