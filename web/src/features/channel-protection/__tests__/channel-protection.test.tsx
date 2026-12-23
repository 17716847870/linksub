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
import { act, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import i18next from 'i18next'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { TooltipProvider } from '@/components/ui/tooltip'
import { api } from '@/lib/api'
import { ROLE } from '@/lib/roles'
import { useAuthStore } from '@/stores/auth-store'

import { ChannelProtectionPage } from '..'
import {
  filterCircuitGroups,
  formatRemainingDuration,
  formatScopePhaseDetail,
  formatScopeTarget,
} from '../lib/format'
import type { ChannelCircuitOverview } from '../types'

function createSampleOverview(
  overrides: Partial<ChannelCircuitOverview> = {}
): ChannelCircuitOverview {
  return {
    global_enabled: true,
    storage_backend: 'redis',
    generated_at_ms: 1700000000000,
    failure_window_seconds: 120,
    failure_threshold: 5,
    failure_min_samples: 6,
    failure_rate_percent: 60,
    base_cooldown_seconds: 30,
    max_cooldown_seconds: 300,
    total_groups: 2,
    total_channels: 3,
    protected_channels: 2,
    healthy_channels: 1,
    impacted_channels: 1,
    recovering_channels: 0,
    unprotected_channels: 1,
    disabled_channels: 0,
    groups: [
      {
        group: 'gpt-welfare',
        group_ratio: 0.5,
        total_count: 2,
        protected_count: 2,
        healthy_count: 1,
        open_count: 0,
        partial_count: 1,
        probe_ready_count: 0,
        recovering_count: 0,
        unprotected_count: 0,
        disabled_count: 0,
        channels: [
          {
            id: 159,
            name: 'Welfare-OpenAI-A',
            type: 1,
            status: 1,
            auto_ban: true,
            protection_active: true,
            priority: 10,
            weight: 1,
            groups: ['gpt-welfare'],
            tag: 'tasksetly',
            multi_key: true,
            multi_key_size: 3,
            model_count: 4,
            health_state: 'partial_open',
            open_scope_count: 1,
            probe_ready_count: 0,
            recovering_count: 0,
            window_total: 10,
            window_failed: 6,
            max_streak: 5,
            max_level: 2,
            next_retry_at_ms: 1700000045000,
            next_retry_in_ms: 45000,
            active_scopes: [
              {
                scope: 'key_model',
                phase: 'open',
                models: ['gpt-5.4'],
                model_hash: 'deadbeef1234',
                key_indices: [2],
                key_hash: 'cafe12345678',
                level: 2,
                streak: 5,
                successes: 0,
                until_ms: 1700000045000,
                remaining_ms: 45000,
                window_total: 10,
                window_failed: 6,
                updated_ms: 1700000000000,
              },
            ],
          },
          {
            id: 184,
            name: 'Welfare-OpenAI-B',
            type: 1,
            status: 1,
            auto_ban: true,
            protection_active: true,
            priority: 10,
            weight: 1,
            groups: ['gpt-welfare'],
            tag: 'xinwang',
            multi_key: false,
            multi_key_size: 0,
            model_count: 2,
            health_state: 'healthy',
            open_scope_count: 0,
            probe_ready_count: 0,
            recovering_count: 0,
            window_total: 8,
            window_failed: 2,
            max_streak: 0,
            max_level: 0,
            next_retry_at_ms: 0,
            next_retry_in_ms: 0,
            active_scopes: [],
          },
        ],
      },
      {
        group: 'default',
        group_ratio: 1,
        total_count: 1,
        protected_count: 0,
        healthy_count: 0,
        open_count: 0,
        partial_count: 0,
        probe_ready_count: 0,
        recovering_count: 0,
        unprotected_count: 1,
        disabled_count: 0,
        channels: [
          {
            id: 201,
            name: 'Default-Claude',
            type: 14,
            status: 1,
            auto_ban: false,
            protection_active: false,
            priority: 0,
            weight: 1,
            groups: ['default'],
            multi_key: false,
            multi_key_size: 0,
            model_count: 3,
            health_state: 'unprotected',
            open_scope_count: 0,
            probe_ready_count: 0,
            recovering_count: 0,
            window_total: 0,
            window_failed: 0,
            max_streak: 0,
            max_level: 0,
            next_retry_at_ms: 0,
            next_retry_in_ms: 0,
            active_scopes: [],
          },
        ],
      },
    ],
    ...overrides,
  }
}

async function renderPage(initialGroup?: string) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  })
  const root = createRootRoute()
  const indexRoute = createRoute({
    getParentRoute: () => root,
    path: '/channel-protection',
    component: () => <ChannelProtectionPage initialGroup={initialGroup} />,
  })
  const channelsRoute = createRoute({
    getParentRoute: () => root,
    path: '/channels',
    component: () => <div>Channels Page</div>,
  })
  const policiesRoute = createRoute({
    getParentRoute: () => root,
    path: '/system-settings/request-policies/$section',
    component: () => <div>Policies Page</div>,
  })

  const router = createRouter({
    routeTree: root.addChildren([indexRoute, channelsRoute, policiesRoute]),
    history: createMemoryHistory({ initialEntries: ['/channel-protection'] }),
  })

  render(
    <QueryClientProvider client={queryClient}>
      <TooltipProvider>
        <RouterProvider router={router} />
      </TooltipProvider>
    </QueryClientProvider>
  )
  await act(() => router.load())
  return { queryClient, router }
}

beforeEach(() => {
  vi.spyOn(window, 'scrollTo').mockImplementation(() => undefined)
  useAuthStore.getState().auth.setUser({
    id: 1,
    username: 'root',
    role: ROLE.SUPER_ADMIN,
  })
})

afterEach(() => {
  useAuthStore.getState().auth.reset()
})

describe('channel-protection format helpers', () => {
  it('formats durations across seconds, minutes, and hours', () => {
    const t = i18next.t.bind(i18next)
    expect(formatRemainingDuration(0, t)).toBe('0s')
    expect(formatRemainingDuration(45_000, t)).toBe('45s')
    expect(formatRemainingDuration(120_000, t)).toBe('2m')
    expect(formatRemainingDuration(125_000, t)).toBe('2m 5s')
    expect(formatRemainingDuration(3_600_000, t)).toBe('1h')
    expect(formatRemainingDuration(3_900_000, t)).toBe('1h 5m')
  })

  it('formats scope targets and phase details cleanly', () => {
    const t = i18next.t.bind(i18next)
    expect(
      formatScopeTarget(
        {
          scope: 'channel',
          phase: 'open',
          level: 1,
          streak: 3,
          successes: 0,
          until_ms: 0,
          remaining_ms: 30_000,
          window_total: 3,
          window_failed: 3,
          updated_ms: 0,
        },
        t
      )
    ).toBe('Entire Channel')

    expect(
      formatScopeTarget(
        {
          scope: 'key_model',
          phase: 'open',
          models: ['gpt-5.4', 'gpt-5.4-mini', 'o3'],
          key_indices: [1, 3],
          level: 2,
          streak: 5,
          successes: 0,
          until_ms: 0,
          remaining_ms: 45_000,
          window_total: 5,
          window_failed: 5,
          updated_ms: 0,
        },
        t
      )
    ).toBe('Key #1, #3 · gpt-5.4, gpt-5.4-mini +1')

    expect(
      formatScopePhaseDetail(
        {
          scope: 'model',
          phase: 'warmup',
          models: ['gpt-5.4'],
          level: 1,
          streak: 0,
          successes: 2,
          until_ms: 0,
          remaining_ms: 60_000,
          warmup_percent: 50,
          window_total: 10,
          window_failed: 1,
          updated_ms: 0,
        },
        t
      )
    ).toBe('Warmup 50% (1m)')
  })

  it('filters groups by group name, health state, protected flag, and model search', () => {
    const overview = createSampleOverview()

    const byModel = filterCircuitGroups(overview.groups, {
      query: 'gpt-5.4',
      group: 'all',
      health: 'all',
      protectedOnly: false,
    })
    expect(byModel).toHaveLength(1)
    expect(byModel[0].group).toBe('gpt-welfare')
    expect(byModel[0].channels.map((c) => c.id)).toEqual([159])

    const protectedOnly = filterCircuitGroups(overview.groups, {
      query: '',
      group: 'all',
      health: 'all',
      protectedOnly: true,
    })
    expect(protectedOnly.map((g) => g.group)).toEqual(['gpt-welfare'])

    const healthyOnly = filterCircuitGroups(overview.groups, {
      query: '',
      group: 'gpt-welfare',
      health: 'healthy',
      protectedOnly: false,
    })
    expect(healthyOnly[0].channels.map((c) => c.id)).toEqual([184])
  })
})

describe('ChannelProtectionPage', () => {
  it('renders grouped channel protection status, filters, and resets a channel circuit', async () => {
    const user = userEvent.setup()
    let currentOverview = createSampleOverview()
    const getSpy = vi.spyOn(api, 'get').mockImplementation(async (url) => {
      if (url === '/api/channel/circuit/status') {
        return { data: { success: true, message: '', data: currentOverview } }
      }
      return { data: { success: true, data: {} } }
    })
    const postSpy = vi.spyOn(api, 'post').mockImplementation(async (url) => {
      if (url === '/api/channel/159/circuit/reset') {
        currentOverview = createSampleOverview({
          healthy_channels: 2,
          impacted_channels: 0,
          groups: [
            {
              ...currentOverview.groups[0],
              healthy_count: 2,
              partial_count: 0,
              channels: [
                {
                  ...currentOverview.groups[0].channels[0],
                  health_state: 'healthy',
                  open_scope_count: 0,
                  window_total: 0,
                  window_failed: 0,
                  max_streak: 0,
                  next_retry_in_ms: 0,
                  active_scopes: [],
                },
                currentOverview.groups[0].channels[1],
              ],
            },
            currentOverview.groups[1],
          ],
        })
        return { data: { success: true, message: '', data: true } }
      }
      return { data: { success: false, message: 'unexpected' } }
    })

    await renderPage()

    expect(await screen.findByText('Welfare-OpenAI-A')).toBeInTheDocument()
    expect(screen.getByText('Welfare-OpenAI-B')).toBeInTheDocument()
    expect(screen.getByText('Default-Claude')).toBeInTheDocument()
    expect(screen.getByText('tasksetly')).toBeInTheDocument()
    expect(screen.getByText('xinwang')).toBeInTheDocument()
    expect(screen.getByText('Key #2 · gpt-5.4')).toBeInTheDocument()
    expect(screen.getByText('Cooldown 45s · L2')).toBeInTheDocument()
    // Channel with window failures but zero streak can still be reset
    expect(
      screen.getByRole('button', {
        name: 'Reset circuit for Welfare-OpenAI-B',
      })
    ).toBeInTheDocument()

    // Scrollable table region has keyboard focusability and group label
    const groupRegion = screen.getByRole('region', {
      name: 'Channels in group gpt-welfare',
    })
    expect(groupRegion).toHaveAttribute('tabindex', '0')

    // Filter to protected channels only hides default group
    await user.click(screen.getByRole('switch', { name: 'Protected only' }))
    expect(screen.queryByText('Default-Claude')).not.toBeInTheDocument()
    expect(screen.getByText('Welfare-OpenAI-A')).toBeInTheDocument()

    // Reset channel #159 via ConfirmDialog
    await user.click(
      screen.getByRole('button', {
        name: 'Reset circuit for Welfare-OpenAI-A',
      })
    )
    const dialog = await screen.findByRole('alertdialog')
    expect(
      within(dialog).getByText('Reset dynamic channel protection')
    ).toBeInTheDocument()
    await user.click(within(dialog).getByRole('button', { name: 'Reset' }))

    await waitFor(() => {
      expect(postSpy).toHaveBeenCalledWith('/api/channel/159/circuit/reset')
    })
    await waitFor(() => {
      expect(screen.queryByText('Key #2 · gpt-5.4')).not.toBeInTheDocument()
    })
    expect(getSpy).toHaveBeenCalledWith('/api/channel/circuit/status')
  })

  it('shows warning banner when global dynamic protection is disabled and hides reset without operate permission', async () => {
    useAuthStore.getState().auth.setUser({
      id: 2,
      username: 'viewer-admin',
      role: ROLE.ADMIN,
      admin_permissions: {
        channel: ['read'],
      },
    })

    vi.spyOn(api, 'get').mockResolvedValue({
      data: {
        success: true,
        message: '',
        data: createSampleOverview({
          global_enabled: false,
          storage_backend: 'memory',
        }),
      },
    })

    await renderPage()

    expect(
      await screen.findByText(
        'Global dynamic channel protection is currently disabled'
      )
    ).toBeInTheDocument()
    expect(screen.getByText('In-Memory')).toBeInTheDocument()
    expect(
      screen.queryByRole('button', {
        name: 'Reset circuit for Welfare-OpenAI-A',
      })
    ).not.toBeInTheDocument()
  })

  it('falls back to all groups when initialGroup does not exist in overview', async () => {
    vi.spyOn(api, 'get').mockResolvedValue({
      data: {
        success: true,
        message: '',
        data: createSampleOverview(),
      },
    })

    await renderPage('removed-group')

    expect(await screen.findByText('Welfare-OpenAI-A')).toBeInTheDocument()
    expect(screen.getByText('Default-Claude')).toBeInTheDocument()
    expect(screen.getByLabelText('Filter by group')).toHaveValue('all')
  })

  it('renders error state when status request fails', async () => {
    vi.spyOn(api, 'get').mockRejectedValue(new Error('network error'))

    await renderPage()

    expect(
      await screen.findByText('Failed to load dynamic protection status')
    ).toBeInTheDocument()
  })
})
