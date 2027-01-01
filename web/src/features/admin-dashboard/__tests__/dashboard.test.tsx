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
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { ThemeProvider } from '@/context/theme-provider'
import { api } from '@/lib/api'
import { useSystemConfigStore } from '@/stores/system-config-store'

import { AdminOperationsDashboard } from '../index'
import type {
  AdminOperationsChannelProfitData,
  AdminOperationsDashboardData,
} from '../types'

vi.mock('@visactor/react-vchart', () => ({
  VChart: () => <div data-testid='mock-vchart' />,
}))

vi.mock('@visactor/vchart', () => ({
  ThemeManager: {
    setCurrentTheme: vi.fn(),
  },
}))

function buildFixture(days = 14): AdminOperationsDashboardData {
  return {
    generated_at: 1796394000,
    days,
    tz_offset_minutes: 480,
    today_start: 1796313600,
    today: {
      active_users: 42,
      login_users: 55,
      new_users: 9,
      top_up_money: 320.5,
      top_up_credit_usd: 64,
      top_up_orders: 6,
      subscription_money: 49.5,
      subscription_orders: 2,
      redemption_money: 20,
      admin_adjust_quota: 2500000,
      admin_adjust_money: 50,
      admin_adjust_count: 1,
      total_revenue_money: 440,
      paying_users: 8,
      redemption_quota: 500000,
      redemption_count: 2,
      consume_quota: 1500000,
      request_count: 820,
      error_count: 10,
      total_tokens: 940000,
      referral_rebate_quota: 25000,
    },
    yesterday: {
      active_users: 30,
      login_users: 40,
      new_users: 6,
      top_up_money: 200,
      top_up_credit_usd: 40,
      top_up_orders: 4,
      subscription_money: 0,
      subscription_orders: 0,
      redemption_money: 0,
      admin_adjust_quota: 0,
      admin_adjust_money: 0,
      admin_adjust_count: 0,
      total_revenue_money: 200,
      paying_users: 4,
      redemption_quota: 0,
      redemption_count: 0,
      consume_quota: 1000000,
      request_count: 600,
      error_count: 5,
      total_tokens: 600000,
      referral_rebate_quota: 10000,
    },
    last_7_days: {
      active_users: 120,
      new_users: 48,
      total_revenue_money: 2170,
      paying_users: 32,
      consume_quota: 9000000,
      request_count: 5200,
      redemption_quota: 1000000,
      redemption_money: 20,
      admin_adjust_quota: 2500000,
      admin_adjust_money: 50,
    },
    last_30_days: {
      active_users: 310,
      new_users: 185,
      total_revenue_money: 8670,
      paying_users: 96,
      consume_quota: 32000000,
      request_count: 19400,
      redemption_quota: 4500000,
      redemption_money: 90,
      admin_adjust_quota: 2500000,
      admin_adjust_money: 50,
    },
    platform: {
      total_users: 1250,
      enabled_users: 1200,
      total_paying_users: 250,
      total_remaining_quota: 25000000,
      active_7d_remaining_quota: 18000000,
      active_14d_remaining_quota: 21000000,
      total_consumed_quota: 75000000,
      all_time_revenue_money: 48270,
      all_time_top_up_orders: 415,
      all_time_redemption_quota: 4500000,
      all_time_redemption_money: 90,
      all_time_admin_adjust_quota: 2500000,
      all_time_admin_adjust_money: 50,
      active_subscriptions: 38,
      enabled_channels: 14,
      total_channels: 16,
      total_referral_rebate_quota: 650000,
    },
    daily_trend: [
      {
        date: '2026-12-04',
        timestamp: 1796313600,
        active_users: 42,
        new_users: 9,
        top_up_money: 320.5,
        subscription_money: 49.5,
        redemption_money: 20,
        redemption_count: 2,
        admin_adjust_quota: 2500000,
        admin_adjust_money: 50,
        admin_adjust_count: 1,
        total_revenue_money: 440,
        order_count: 11,
        redemption_quota: 500000,
        consume_quota: 1500000,
        request_count: 820,
        error_count: 10,
        total_tokens: 940000,
      },
    ],
    top_users_today: [
      {
        user_id: 7,
        username: 'plank',
        consume_quota: 900000,
        request_count: 320,
        total_tokens: 520000,
      },
    ],
    top_models_today: [
      {
        model_name: 'claude-sonnet-4-5',
        consume_quota: 1100000,
        request_count: 480,
        total_tokens: 680000,
        active_users: 28,
      },
    ],
    payment_breakdown: [
      {
        payment_method: 'alipay',
        source: 'topup',
        order_count: 5,
        total_money: 280,
        credit_usd: 56,
      },
      {
        payment_method: 'redemption',
        source: 'redemption',
        order_count: 2,
        total_money: 20,
        credit_usd: 0,
      },
      {
        payment_method: 'admin_adjust',
        source: 'admin_adjust',
        order_count: 1,
        total_money: 50,
        credit_usd: 0,
      },
    ],
    recent_top_ups: [
      {
        id: 99,
        user_id: 7,
        username: 'plank',
        source: 'topup',
        payment_method: 'alipay',
        amount: 10,
        money: 50,
        completed_at: 1796393000,
      },
      {
        id: 100,
        user_id: 8,
        username: 'card-buyer',
        source: 'redemption',
        payment_method: 'redemption',
        amount: 0,
        quota: 10000000,
        money: 20,
        completed_at: 1796393100,
      },
      {
        id: 101,
        user_id: 9,
        username: 'vip-client',
        source: 'admin_adjust',
        payment_method: 'user.quota_add',
        amount: 0,
        quota: 2500000,
        money: 50,
        completed_at: 1796393200,
      },
    ],
  }
}

function buildChannelProfitFixture(
  nowSec = Math.floor(Date.now() / 1000)
): AdminOperationsChannelProfitData {
  return {
    generated_at: nowSec,
    channels: [
      {
        id: 188,
        name: 'gpt-007',
        type: 59,
        status: 1,
        group: 'GPT6.3-福利',
        tag: 'shunapi',
        base_url: 'https://api.shunapi.xyz',
        balance: 6.19,
        balance_updated_time: nowSec,
        used_quota: 100_000_000, // $200
        today_used_quota: 15_000_000, // $30
        upstream_used: 140,
        upstream_today_used: 15,
        upstream_used_updated_time: nowSec,
        is_multi_key: false,
      },
      {
        id: 209,
        name: 'gpt-0.1',
        type: 59,
        status: 1,
        group: 'GPT-PRO',
        tag: 'shunapi',
        base_url: 'https://api.shunapi.xyz',
        balance: 6.19,
        balance_updated_time: nowSec,
        used_quota: 25_000_000, // $50
        today_used_quota: 5_000_000, // $10
        upstream_used: 30,
        upstream_today_used: 6,
        upstream_used_updated_time: nowSec,
        is_multi_key: false,
      },
      {
        id: 300,
        name: 'standalone-openai',
        type: 1,
        status: 1,
        group: 'default',
        base_url: 'https://api.openai.com',
        balance: 50,
        balance_updated_time: nowSec,
        used_quota: 10_000_000, // $20
        today_used_quota: 2_500_000, // $5
        upstream_used: null,
        upstream_today_used: null,
        upstream_used_updated_time: 0,
        is_multi_key: false,
      },
    ],
  }
}

let queryClient: QueryClient

beforeEach(() => {
  useSystemConfigStore.setState(useSystemConfigStore.getInitialState(), true)
  queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
})

afterEach(() => {
  cleanup()
  queryClient.clear()
  vi.restoreAllMocks()
})

function renderDashboard() {
  return render(
    <ThemeProvider>
      <QueryClientProvider client={queryClient}>
        <AdminOperationsDashboard />
      </QueryClientProvider>
    </ThemeProvider>
  )
}

describe('AdminOperationsDashboard', () => {
  it('loads and renders business KPIs, platform snapshot, channel profit summary, and breakdown tables', async () => {
    const getSpy = vi.spyOn(api, 'get').mockImplementation(async (url, cfg) => {
      if (url === '/api/data/admin/operations/channel-profit') {
        return {
          data: { success: true, data: buildChannelProfitFixture() },
        } as never
      }
      const days = Number(cfg?.params?.days ?? 14)
      return {
        data: { success: true, data: buildFixture(days) },
      } as never
    })

    const user = userEvent.setup()
    renderDashboard()

    await waitFor(() => {
      expect(screen.getByText('42')).toBeTruthy()
    })

    expect(screen.getByText('9')).toBeTruthy()
    expect(screen.getByText('14 / 16')).toBeTruthy()
    expect(screen.getByText('11 / 8')).toBeTruthy()
    expect(screen.getByText('Excludes admin and disabled')).toBeTruthy()
    expect(screen.getByText(/7d active:.*36/)).toBeTruthy()
    expect(screen.getByText(/14d active:.*42/)).toBeTruthy()
    expect(screen.getAllByText('plank (#7)').length).toBeGreaterThanOrEqual(1)
    expect(screen.getByText('card-buyer (#8)')).toBeTruthy()
    expect(screen.getByText('vip-client (#9)')).toBeTruthy()
    expect(screen.getByText('claude-sonnet-4-5')).toBeTruthy()

    // Channel profit summary loads independently and expands multi-group sub-channels.
    expect(await screen.findByText('shunapi')).toBeTruthy()
    expect(screen.getByText('standalone-openai')).toBeTruthy()
    expect(screen.getAllByText('+$19').length).toBeGreaterThanOrEqual(1)
    expect(screen.getAllByText('+$80').length).toBeGreaterThanOrEqual(1)

    await user.click(
      screen.getByRole('button', { name: /Expand sub-channels for shunapi/i })
    )
    expect(await screen.findByText('gpt-007')).toBeTruthy()
    expect(screen.getByText('gpt-0.1')).toBeTruthy()

    expect(getSpy).toHaveBeenCalledWith(
      '/api/data/admin/operations',
      expect.objectContaining({
        params: expect.objectContaining({ days: 14 }),
      })
    )
    expect(getSpy).toHaveBeenCalledWith(
      '/api/data/admin/operations/channel-profit',
      expect.objectContaining({
        params: expect.objectContaining({ tz_offset: expect.any(Number) }),
      })
    )
  })

  it('requests updated range when switching between 7d, 14d, and 30d tabs without refetching channel profit', async () => {
    const user = userEvent.setup()
    const getSpy = vi.spyOn(api, 'get').mockImplementation(async (url, cfg) => {
      if (url === '/api/data/admin/operations/channel-profit') {
        return {
          data: { success: true, data: buildChannelProfitFixture() },
        } as never
      }
      const days = Number(cfg?.params?.days ?? 14)
      return {
        data: { success: true, data: buildFixture(days) },
      } as never
    })

    renderDashboard()
    await waitFor(() => {
      expect(screen.getByText('42')).toBeTruthy()
    })

    await user.click(screen.getByRole('tab', { name: /30/ }))

    await waitFor(() => {
      expect(getSpy).toHaveBeenCalledWith(
        '/api/data/admin/operations',
        expect.objectContaining({
          params: expect.objectContaining({ days: 30 }),
        })
      )
    })

    const channelProfitCalls = getSpy.mock.calls.filter(
      ([url]) => url === '/api/data/admin/operations/channel-profit'
    )
    expect(channelProfitCalls).toHaveLength(1)
  })

  it('keeps main operations dashboard visible even when channel profit endpoint fails', async () => {
    vi.spyOn(api, 'get').mockImplementation(async (url) => {
      if (url === '/api/data/admin/operations/channel-profit') {
        throw new Error('channel profit failed')
      }
      return {
        data: { success: true, data: buildFixture(14) },
      } as never
    })

    renderDashboard()

    await waitFor(() => {
      expect(screen.getByText('42')).toBeTruthy()
    })
    expect(
      await screen.findByText('Failed to load channel profit summary')
    ).toBeTruthy()
  })

  it('displays error state and retries when API request fails', async () => {
    const user = userEvent.setup()
    let mainCalls = 0
    const getSpy = vi.spyOn(api, 'get').mockImplementation(async (url) => {
      if (url === '/api/data/admin/operations/channel-profit') {
        return {
          data: { success: true, data: buildChannelProfitFixture() },
        } as never
      }
      mainCalls += 1
      if (mainCalls === 1) {
        throw new Error('network error')
      }
      return {
        data: { success: true, data: buildFixture(14) },
      } as never
    })

    renderDashboard()

    const retryButton = await screen.findByRole('button', {
      name: /retry|重试/i,
    })
    await user.click(retryButton)

    await waitFor(() => {
      expect(screen.getByText('42')).toBeTruthy()
    })
    const mainEndpointCalls = getSpy.mock.calls.filter(
      ([url]) => url === '/api/data/admin/operations'
    )
    expect(mainEndpointCalls).toHaveLength(2)
  })

  it('passes refresh=1 to bypass backend cache only when clicking Refresh', async () => {
    const user = userEvent.setup()
    const getSpy = vi.spyOn(api, 'get').mockImplementation(async (url) => {
      if (url === '/api/data/admin/operations/channel-profit') {
        return {
          data: { success: true, data: buildChannelProfitFixture() },
        } as never
      }
      return {
        data: { success: true, data: buildFixture(14) },
      } as never
    })

    renderDashboard()
    await waitFor(() => {
      expect(screen.getByText('42')).toBeTruthy()
    })
    const initialMainCalls = getSpy.mock.calls.filter(
      ([url]) => url === '/api/data/admin/operations'
    )
    expect(initialMainCalls).toHaveLength(1)
    expect(initialMainCalls[0]?.[1]?.params).not.toHaveProperty('refresh')

    await user.click(screen.getByRole('button', { name: /^refresh$|^刷新$/i }))
    await waitFor(() => {
      const mainCalls = getSpy.mock.calls.filter(
        ([url]) => url === '/api/data/admin/operations'
      )
      expect(mainCalls).toHaveLength(2)
      expect(mainCalls[1]?.[1]?.params).toMatchObject({
        days: 14,
        refresh: 1,
      })
    })
  })

  it('filters channel profit statistics by configured channels and saves updated selection', async () => {
    const user = userEvent.setup()
    vi.spyOn(api, 'get').mockImplementation(async (url) => {
      if (url === '/api/data/admin/operations/channel-profit') {
        return {
          data: {
            success: true,
            data: {
              ...buildChannelProfitFixture(),
              selected_channel_ids: [188],
            },
          },
        } as never
      }
      return {
        data: { success: true, data: buildFixture(14) },
      } as never
    })
    const putSpy = vi.spyOn(api, 'put').mockResolvedValue({
      data: {
        success: true,
        data: { selected_channel_ids: [188, 209] },
      },
    } as never)

    renderDashboard()

    // With only channel #188 configured, today profit is $30 - $15 = +$15 and
    // unconfigured standalone-openai is excluded from the table.
    expect((await screen.findAllByText('+$15')).length).toBeGreaterThanOrEqual(
      1
    )
    expect(screen.queryByText('standalone-openai')).toBeNull()

    await user.click(
      screen.getByRole('button', { name: /Configure Channels/i })
    )
    expect(
      await screen.findByText('Configure Profit Channels')
    ).toBeInTheDocument()

    // Toggle gpt-0.1 (#209) into the selection and save.
    await user.click(screen.getByText('gpt-0.1'))
    await user.click(screen.getByRole('button', { name: /^Save$/i }))

    await waitFor(() => {
      expect(putSpy).toHaveBeenCalledWith(
        '/api/data/admin/operations/channel-profit/config',
        { channel_ids: [188, 209] }
      )
    })

    // Immediately reflects combined profit of #188 + #209 ($40 - $21 = +$19).
    expect((await screen.findAllByText('+$19')).length).toBeGreaterThanOrEqual(
      1
    )
  })
})
