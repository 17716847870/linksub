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
import { act, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { createInstance } from 'i18next'
import type { ReactNode } from 'react'
import { I18nextProvider, initReactI18next } from 'react-i18next'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { TopUpCampaigns } from '@/features/topup-campaigns'
import { TopUpCampaignBanner } from '@/features/topup-campaigns/components/campaign-global-banner'
import { CampaignRecordsDialog } from '@/features/topup-campaigns/components/campaign-records-dialog'
import { Wallet } from '@/features/wallet'
import { RechargeFormCard } from '@/features/wallet/components/recharge-form-card'
import { TopUpCampaignCard } from '@/features/wallet/components/topup-campaign-card'
import en from '@/i18n/locales/en.json'
import zh from '@/i18n/locales/zh.json'
import { api } from '@/lib/api'
import { useSystemConfigStore } from '@/stores/system-config-store'

vi.mock('@tanstack/react-router', () => ({
  Link: (props: { to: string; children?: ReactNode; className?: string }) => (
    <a href={props.to} className={props.className}>
      {props.children}
    </a>
  ),
  useRouterState: () => '/dashboard/overview',
}))

const i18n = createInstance()

describe('Wallet active top-up campaign display', () => {
  beforeEach(async () => {
    localStorage.clear()
    useSystemConfigStore.setState({
      config: {
        ...useSystemConfigStore.getState().config,
        currency: {
          displayInCurrency: true,
          quotaPerUnit: 500000,
          quotaDisplayType: 'CNY',
          usdExchangeRate: 1,
          customCurrencySymbol: '¥',
          customCurrencyExchangeRate: 1,
        },
      },
    })
    await i18n.use(initReactI18next).init({
      lng: 'zh',
      fallbackLng: false,
      nsSeparator: false,
      resources: { en, zh },
      interpolation: { escapeValue: false },
    })
  })

  afterEach(() => {
    localStorage.clear()
    vi.restoreAllMocks()
    vi.useRealTimers()
  })

  it('renders active campaign in standalone TopUpCampaignCard without embedding it inside RechargeFormCard', async () => {
    const activeCampaign = {
      id: 1,
      name: '双12充值活动',
      description: '限时充赠活动',
      start_time: 1765468800,
      end_time: 1765555200,
      exclude_referral_rebate: true,
      phase: 'active' as const,
      rules: [
        {
          match_type: 'exact' as const,
          match_quota: 5000000,
          bonus_type: 'fixed' as const,
          bonus_quota: 500000,
        },
        {
          match_type: 'range' as const,
          max_quota: 25000000,
          max_exclusive: true,
          bonus_type: 'percent' as const,
          bonus_percent: 5,
        },
      ],
    }

    const { unmount } = render(
      <I18nextProvider i18n={i18n}>
        <RechargeFormCard
          topupInfo={{
            enable_online_topup: false,
            enable_stripe_topup: false,
            enable_redemption: true,
            pay_methods: [],
            min_topup: 1,
            stripe_min_topup: 1,
            amount_options: [],
            discount: {},
            active_campaign: activeCampaign,
          }}
          presetAmounts={[]}
          selectedPreset={null}
          topupAmount={0}
          paymentAmount={0}
          calculating={false}
          paymentLoading={null}
          redemptionCode=''
          redeeming={false}
          onSelectPreset={vi.fn()}
          onTopupAmountChange={vi.fn()}
          onPaymentMethodSelect={vi.fn()}
          onRedemptionCodeChange={vi.fn()}
          onRedeem={vi.fn()}
        />
      </I18nextProvider>
    )

    expect(screen.queryByText('双12充值活动')).not.toBeInTheDocument()
    unmount()

    const onGoToRedeem = vi.fn()
    render(
      <I18nextProvider i18n={i18n}>
        <TopUpCampaignCard
          campaign={activeCampaign}
          redemptionEnabled
          onGoToRedeem={onGoToRedeem}
        />
      </I18nextProvider>
    )

    expect(screen.getByText('双12充值活动')).toBeVisible()
    expect(screen.getByText('限时充赠活动')).toBeVisible()
    expect(
      screen.getByText('命中本次活动赠送规则的兑换不计入邀请返利。')
    ).toBeVisible()
    expect(screen.getByRole('button', { name: '去兑换' })).toBeVisible()

    await act(() => i18n.changeLanguage('en'))
    expect(
      screen.getByText(
        'Redemptions that qualify for this campaign bonus are not included in referral rebates.'
      )
    ).toBeVisible()
  })

  it('opens the create campaign drawer when clicking Create Campaign on the admin page', async () => {
    const user = userEvent.setup()
    vi.spyOn(api, 'get').mockResolvedValue({
      data: {
        success: true,
        data: { items: [], total: 0, page: 1, page_size: 10 },
      },
    })
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    })

    render(
      <QueryClientProvider client={queryClient}>
        <I18nextProvider i18n={i18n}>
          <TopUpCampaigns />
        </I18nextProvider>
      </QueryClientProvider>
    )

    const createButton = screen.getByRole('button', { name: '创建活动' })
    await user.click(createButton)

    expect(await screen.findByText('创建充值活动')).toBeVisible()
    expect(screen.getByLabelText('活动名称')).toBeVisible()
    expect(screen.getByLabelText('活动说明')).toBeVisible()
    expect(screen.getByLabelText('活动规则')).toBeVisible()

    const immediateBtn = screen.getByRole('button', { name: '立即预热' })
    const oneDayBeforeBtn = screen.getByRole('button', { name: '提前 1 天' })
    expect(immediateBtn).toHaveAttribute('aria-pressed', 'true')
    expect(oneDayBeforeBtn).toHaveAttribute('aria-pressed', 'false')

    await user.click(oneDayBeforeBtn)
    expect(oneDayBeforeBtn).toHaveAttribute('aria-pressed', 'true')
    expect(immediateBtn).toHaveAttribute('aria-pressed', 'false')

    await user.click(immediateBtn)
    expect(immediateBtn).toHaveAttribute('aria-pressed', 'true')
    expect(oneDayBeforeBtn).toHaveAttribute('aria-pressed', 'false')
  })

  it('keeps long descriptions constrained so status, rules, and actions remain visible', async () => {
    const longDescription =
      '双 12 限时充赠开启！活动期间使用兑换码充值，单笔命中下方指定面额或金额区间即可自动获得额外赠送额度，即时到账，不限卡密购买时间，多充多送。'
    const now = Math.floor(Date.now() / 1000)
    vi.spyOn(api, 'get').mockResolvedValue({
      data: {
        success: true,
        data: {
          items: [
            {
              id: 1,
              name: '双12充值活动',
              description: longDescription,
              status: 1,
              start_time: now - 3600,
              end_time: now + 3600,
              exclude_referral_rebate: true,
              rules: [
                {
                  match_type: 'exact',
                  match_quota: 5000000,
                  bonus_type: 'fixed',
                  bonus_quota: 500000,
                },
              ],
              total_redemptions: 2,
              total_base_quota: 10000000,
              total_bonus_quota: 1000000,
              created_by: 1,
              created_at: now - 7200,
              updated_at: now - 3600,
            },
          ],
          total: 1,
          page: 1,
          page_size: 10,
        },
      },
    })
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    })

    render(
      <QueryClientProvider client={queryClient}>
        <I18nextProvider i18n={i18n}>
          <TopUpCampaigns />
        </I18nextProvider>
      </QueryClientProvider>
    )

    const descEl = await screen.findByText(longDescription)
    expect(descEl).toHaveAttribute('title', longDescription)
    expect(descEl).toHaveAttribute('data-table-text', 'secondary')
    expect(descEl.closest('td')).toHaveClass('whitespace-normal')
    const statusText = screen.getByText('生效')
    const statusBadge = statusText.closest('[data-slot="status-badge"]')
    expect(statusText).not.toHaveClass('truncate')
    expect(statusBadge).toHaveClass('max-w-none', 'shrink-0')
    expect(statusBadge).not.toHaveClass('-ml-1.5')
    expect(screen.getByRole('button', { name: '查看参与记录' })).toBeVisible()
    expect(screen.getByRole('button', { name: '编辑' })).toBeVisible()
    expect(screen.getByRole('button', { name: '删除' })).toBeVisible()
  })

  it('renders persistent upcoming warmup and active live global campaign banners, retries on clock skew, and avoids premature banner requests when wallet module is disabled', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    const now = Math.floor(Date.now() / 1000)
    let bannerCallCount = 0
    let sidebarModulesAdmin = ''

    vi.spyOn(api, 'get').mockImplementation(async (url: string) => {
      if (url === '/api/status') {
        return {
          data: {
            success: true,
            data: { SidebarModulesAdmin: sidebarModulesAdmin },
          },
        }
      }
      if (url === '/api/user/topup/campaign/banner') {
        bannerCallCount += 1
        // Simulate client clock 0.5s ahead of server: both initial fetch (#1)
        // and first boundary fetch (#2) still return 'upcoming', requiring 5s retry (#3).
        if (bannerCallCount <= 2) {
          return {
            data: {
              success: true,
              data: {
                id: 9,
                name: '双12活动预热',
                description: '',
                start_time: now + 2,
                end_time: now + 86400,
                exclude_referral_rebate: true,
                phase: 'upcoming',
                rules: [
                  {
                    match_type: 'exact',
                    match_quota: 5000000,
                    bonus_type: 'fixed',
                    bonus_quota: 500000,
                  },
                ],
              },
            },
          }
        }
        return {
          data: {
            success: true,
            data: {
              id: 9,
              name: '双12正式开启',
              description: '',
              start_time: now + 2,
              end_time: now + 86400,
              exclude_referral_rebate: true,
              phase: 'active',
              rules: [
                {
                  match_type: 'exact',
                  match_quota: 5000000,
                  bonus_type: 'fixed',
                  bonus_quota: 500000,
                },
              ],
            },
          },
        }
      }
      throw new Error(`unexpected GET ${url}`)
    })

    const qc1 = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    })
    const { unmount } = render(
      <QueryClientProvider client={qc1}>
        <I18nextProvider i18n={i18n}>
          <TopUpCampaignBanner />
        </I18nextProvider>
      </QueryClientProvider>
    )

    expect(await screen.findByText('活动预热')).toBeVisible()
    expect(screen.getByText('双12活动预热')).toBeVisible()
    expect(screen.getByRole('link', { name: '前往钱包' })).toHaveAttribute(
      'href',
      '/wallet'
    )
    expect(
      screen.queryByRole('button', { name: '关闭横幅' })
    ).not.toBeInTheDocument()

    // First boundary tick hits clock skew (server still returns upcoming).
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2500)
    })
    expect(bannerCallCount).toBe(2)

    // 5-second fallback retry fires because dataUpdatedAt changed, advancing to active.
    await act(async () => {
      await vi.advanceTimersByTimeAsync(5200)
    })
    expect(bannerCallCount).toBe(3)
    expect(await screen.findByText('限时活动')).toBeVisible()
    expect(screen.getByText('双12正式开启')).toBeVisible()
    expect(screen.getByRole('link', { name: '立即参与' })).toHaveAttribute(
      'href',
      '/wallet'
    )
    unmount()

    const countBeforeDisabledMount = bannerCallCount
    localStorage.clear()
    sidebarModulesAdmin = JSON.stringify({
      personal: { enabled: true, topup: false },
    })
    const qcHidden = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    })
    render(
      <QueryClientProvider client={qcHidden}>
        <I18nextProvider i18n={i18n}>
          <TopUpCampaignBanner />
        </I18nextProvider>
      </QueryClientProvider>
    )
    await act(async () => {
      await vi.advanceTimersByTimeAsync(100)
    })
    expect(bannerCallCount).toBe(countBeforeDisabledMount)
    expect(screen.queryByText('双12正式开启')).not.toBeInTheDocument()
  })

  it('silently refreshes wallet campaign at start_time (including clock-skew retry) without flashing skeleton or losing redemption input focus', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    const user = userEvent.setup({
      advanceTimers: (ms) => vi.advanceTimersByTimeAsync(ms),
    })
    const now = Math.floor(Date.now() / 1000)
    let topupInfoCallCount = 0

    vi.spyOn(api, 'get').mockImplementation(async (url: string) => {
      if (url === '/api/status') {
        return { data: { success: true, data: {} } }
      }
      if (url === '/api/user/self') {
        return {
          data: {
            success: true,
            data: { id: 1, username: 'alice', quota: 0, used_quota: 0 },
          },
        }
      }
      if (
        url === '/api/subscription/plans' ||
        url === '/api/subscription/self'
      ) {
        return { data: { success: true, data: [] } }
      }
      if (url === '/api/user/topup/info') {
        topupInfoCallCount += 1
        const isStillUpcoming = topupInfoCallCount <= 2
        const campaignPayload = {
          id: 12,
          name: '双12整点抢兑',
          description: '到点即送',
          start_time: now + 2,
          end_time: now + 3600,
          exclude_referral_rebate: true,
          phase: isStillUpcoming ? ('upcoming' as const) : ('active' as const),
          rules: [
            {
              match_type: 'exact' as const,
              match_quota: 5000000,
              bonus_type: 'fixed' as const,
              bonus_quota: 500000,
            },
          ],
        }
        return {
          data: {
            success: true,
            data: {
              enable_online_topup: false,
              enable_stripe_topup: false,
              enable_redemption: true,
              pay_methods: [],
              min_topup: 1,
              stripe_min_topup: 1,
              amount_options: [],
              discount: {},
              active_campaign: isStillUpcoming ? null : campaignPayload,
              upcoming_campaign: isStillUpcoming ? campaignPayload : null,
            },
          },
        }
      }
      throw new Error(`unexpected GET ${url}`)
    })

    const qc = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    })
    render(
      <QueryClientProvider client={qc}>
        <I18nextProvider i18n={i18n}>
          <Wallet />
        </I18nextProvider>
      </QueryClientProvider>
    )

    expect(await screen.findByText('双12整点抢兑')).toBeVisible()
    expect(screen.getByText('活动预热')).toBeVisible()

    const codeInput = screen.getByPlaceholderText('输入您的兑换码')
    await user.click(codeInput)
    await user.type(codeInput, 'READY-CODE-1212')
    expect(codeInput).toHaveFocus()
    expect(codeInput).toHaveValue('READY-CODE-1212')

    // Boundary tick #1: server clock slightly behind, still returns upcoming.
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2500)
    })
    expect(topupInfoCallCount).toBe(2)
    expect(codeInput).toBeInTheDocument()
    expect(codeInput).toHaveFocus()
    expect(codeInput).toHaveValue('READY-CODE-1212')

    // 5-second retry tick #2: transitions to active silently without unmounting input.
    await act(async () => {
      await vi.advanceTimersByTimeAsync(5200)
    })
    expect(topupInfoCallCount).toBe(3)
    expect(await screen.findByText('限时活动')).toBeVisible()
    expect(screen.getByRole('button', { name: '去兑换' })).toBeVisible()
    expect(codeInput).toBeInTheDocument()
    expect(codeInput).toHaveFocus()
    expect(codeInput).toHaveValue('READY-CODE-1212')
  })

  it('refreshes campaign summary totals inside CampaignRecordsDialog instead of showing stale row counts', async () => {
    const now = Math.floor(Date.now() / 1000)
    vi.spyOn(api, 'get').mockImplementation(async (url: string) => {
      if (url === '/api/topup_campaign/1') {
        return {
          data: {
            success: true,
            data: {
              id: 1,
              name: '双12充值活动',
              description: '',
              status: 1,
              start_time: now - 3600,
              end_time: now + 3600,
              show_banner: true,
              banner_start_time: 0,
              exclude_referral_rebate: true,
              rules: [],
              total_redemptions: 3,
              total_base_quota: 15000000,
              total_bonus_quota: 1500000,
              created_by: 1,
              created_at: now - 7200,
              updated_at: now - 10,
            },
          },
        }
      }
      if (url === '/api/topup_campaign/1/records') {
        return {
          data: {
            success: true,
            data: { items: [], total: 0, page: 1, page_size: 10 },
          },
        }
      }
      throw new Error(`unexpected GET ${url}`)
    })

    const qc = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    })
    render(
      <QueryClientProvider client={qc}>
        <I18nextProvider i18n={i18n}>
          <CampaignRecordsDialog
            open
            onOpenChange={vi.fn()}
            campaign={{
              id: 1,
              name: '双12充值活动',
              description: '',
              status: 1,
              start_time: now - 3600,
              end_time: now + 3600,
              show_banner: true,
              banner_start_time: 0,
              exclude_referral_rebate: true,
              rules: [],
              total_redemptions: 0,
              total_base_quota: 0,
              total_bonus_quota: 0,
              created_by: 1,
              created_at: now - 7200,
              updated_at: now - 3600,
            }}
          />
        </I18nextProvider>
      </QueryClientProvider>
    )

    expect(await screen.findByText('3')).toBeVisible()
    expect(screen.getByText('¥30')).toBeVisible()
    expect(screen.getByText('¥3')).toBeVisible()
  })

  it('shows full upcoming warmup campaign details and not-started warning in standalone wallet campaign card', () => {
    render(
      <I18nextProvider i18n={i18n}>
        <TopUpCampaignCard
          campaign={{
            id: 1,
            name: '双12充值活动',
            description: '双 12 限时充赠开启！',
            rule_text: '1. 单笔兑换码命中档位即享赠送。\n2. 赠送额度实时到账。',
            start_time: 1765468800,
            end_time: 1765555200,
            exclude_referral_rebate: true,
            phase: 'upcoming',
            rules: [
              {
                match_type: 'exact',
                match_quota: 5000000,
                bonus_type: 'fixed',
                bonus_quota: 500000,
              },
            ],
          }}
          redemptionEnabled
        />
      </I18nextProvider>
    )

    expect(screen.getByText('活动预热')).toBeVisible()
    expect(screen.getByText('双12充值活动')).toBeVisible()
    expect(screen.getByText('双 12 限时充赠开启！')).toBeVisible()
    expect(screen.getByText('活动规则')).toBeVisible()
    expect(screen.getByText(/单笔兑换码命中档位即享赠送。/)).toBeVisible()
    expect(screen.getByText(/赠送额度实时到账。/)).toBeVisible()
    expect(
      screen.getByText(
        '活动尚未开始，当前兑换暂不享受活动赠送，请待活动开始后再兑换。'
      )
    ).toBeVisible()
    expect(
      screen.getByText('命中本次活动赠送规则的兑换不计入邀请返利。')
    ).toBeVisible()
    expect(
      screen.queryByRole('button', { name: '去兑换' })
    ).not.toBeInTheDocument()
  })
})
