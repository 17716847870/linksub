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
import {
  keepPreviousData,
  useQuery,
  useQueryClient,
} from '@tanstack/react-query'
import {
  Activity,
  CreditCard,
  Flame,
  Gift,
  Radio,
  RefreshCw,
  TrendingDown,
  TrendingUp,
  UserPlus,
  Users,
  Wallet,
} from 'lucide-react'
import { useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { ErrorState } from '@/components/error-state'
import { SectionPageLayout } from '@/components/layout'
import {
  FadeIn,
  StaggerContainer,
  StaggerItem,
} from '@/components/page-transition'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs'
import {
  StatCard,
  type StatCardDetail,
} from '@/features/dashboard/components/ui/stat-card'
import { toIntlLocale } from '@/i18n/languages'
import {
  formatLocalCurrencyAmount,
  formatQuotaWithCurrency,
} from '@/lib/currency'
import {
  formatCompactNumber,
  formatNumber,
  formatTimestampToDate,
} from '@/lib/format'
import { cn } from '@/lib/utils'

import { getAdminOperationsDashboard } from './api'
import { ChannelProfitPanel } from './components/channel-profit-panel'
import { OperationsBreakdowns } from './components/operations-breakdowns'
import { OperationsTrendChart } from './components/operations-trend-chart'
import {
  computeDayOverDayDelta,
  computeErrorRatePercent,
  type DayOverDayDelta,
} from './lib/charts'
import type { OperationsRangeDays } from './types'

const RANGE_OPTIONS: OperationsRangeDays[] = [7, 14, 30]

function DeltaBadge(props: { delta: DayOverDayDelta; inverse?: boolean }) {
  let toneClass = 'bg-muted text-muted-foreground'
  if (props.delta.direction === 'up') {
    toneClass = props.inverse
      ? 'bg-destructive/10 text-destructive'
      : 'bg-success/10 text-success'
  } else if (props.delta.direction === 'down') {
    toneClass = props.inverse
      ? 'bg-success/10 text-success'
      : 'bg-warning/10 text-warning'
  }

  return (
    <Badge
      variant='secondary'
      className={cn(
        'gap-1 px-1.5 py-0.5 font-mono text-[11px] font-medium tabular-nums',
        toneClass
      )}
    >
      {props.delta.direction === 'up' && (
        <TrendingUp className='size-3' aria-hidden='true' />
      )}
      {props.delta.direction === 'down' && (
        <TrendingDown className='size-3' aria-hidden='true' />
      )}
      <span>{props.delta.label}</span>
    </Badge>
  )
}

interface PlatformSnapshotItem {
  key: string
  label: string
  value: string
  subtext: string
  extraSubtexts?: string[]
  icon: typeof Wallet
}

function formatMoney(
  value: number | undefined,
  locale: string | undefined
): string {
  return formatLocalCurrencyAmount(value ?? 0, {
    locale,
    digitsLarge: 2,
    digitsSmall: 2,
    abbreviate: false,
  })
}

function formatQuotaValue(
  value: number | undefined,
  locale: string | undefined
): string {
  return formatQuotaWithCurrency(value ?? 0, {
    locale,
    digitsLarge: 2,
    digitsSmall: 4,
    abbreviate: false,
  })
}

export function AdminOperationsDashboard() {
  const { t, i18n } = useTranslation()
  const queryClient = useQueryClient()
  const locale = toIntlLocale(i18n.resolvedLanguage || i18n.language)
  const [days, setDays] = useState<OperationsRangeDays>(14)
  const tzOffsetMinutes = useMemo(() => -new Date().getTimezoneOffset(), [])
  const forceRefreshRef = useRef(false)

  const query = useQuery({
    queryKey: ['admin-operations-dashboard', days, tzOffsetMinutes],
    queryFn: () => {
      const refresh = forceRefreshRef.current
      forceRefreshRef.current = false
      return getAdminOperationsDashboard({
        days,
        tzOffsetMinutes,
        refresh,
      })
    },
    placeholderData: keepPreviousData,
    staleTime: 60_000,
  })

  const data = query.data
  const loading = query.isPending && !data

  const today = data?.today
  const yesterday = data?.yesterday
  const last7Days = data?.last_7_days
  const last30Days = data?.last_30_days
  const platform = data?.platform

  const activeDelta = computeDayOverDayDelta(
    today?.active_users ?? 0,
    yesterday?.active_users ?? 0,
    locale
  )
  const newUsersDelta = computeDayOverDayDelta(
    today?.new_users ?? 0,
    yesterday?.new_users ?? 0,
    locale
  )
  const revenueDelta = computeDayOverDayDelta(
    today?.total_revenue_money ?? 0,
    yesterday?.total_revenue_money ?? 0,
    locale
  )
  const consumeDelta = computeDayOverDayDelta(
    today?.consume_quota ?? 0,
    yesterday?.consume_quota ?? 0,
    locale
  )

  const todayOrderCount =
    (today?.top_up_orders ?? 0) +
    (today?.subscription_orders ?? 0) +
    (today?.redemption_count ?? 0) +
    (today?.admin_adjust_count ?? 0)
  const todayErrorRate = computeErrorRatePercent(
    today?.request_count ?? 0,
    today?.error_count ?? 0
  )
  const payingRate =
    platform && platform.total_users > 0
      ? (platform.total_paying_users / platform.total_users) * 100
      : 0

  const activeDetails: StatCardDetail[] = [
    {
      label: t('Logged in today'),
      value: formatNumber(today?.login_users ?? 0, locale),
    },
    {
      label: t('7d / 30d Active'),
      value: `${formatNumber(last7Days?.active_users ?? 0, locale)} / ${formatNumber(last30Days?.active_users ?? 0, locale)}`,
    },
  ]

  const newUsersDetails: StatCardDetail[] = [
    {
      label: t('7d / 30d New'),
      value: `${formatNumber(last7Days?.new_users ?? 0, locale)} / ${formatNumber(last30Days?.new_users ?? 0, locale)}`,
    },
    {
      label: t('Total / Paying'),
      value: `${formatNumber(platform?.total_users ?? 0, locale)} / ${formatNumber(platform?.total_paying_users ?? 0, locale)} (${formatNumber(payingRate, locale)}%)`,
    },
  ]

  const revenueDetails: StatCardDetail[] = [
    {
      label: t('Orders / Payers'),
      value: `${formatNumber(todayOrderCount, locale)} / ${formatNumber(today?.paying_users ?? 0, locale)}`,
    },
    {
      label: t('Redemptions / Admin'),
      value: `${formatMoney(today?.redemption_money, locale)} / ${formatMoney(today?.admin_adjust_money, locale)}`,
    },
  ]

  const consumeDetails: StatCardDetail[] = [
    {
      label: t('Requests / Tokens'),
      value: `${formatNumber(today?.request_count ?? 0, locale)} / ${formatCompactNumber(today?.total_tokens ?? 0, locale)}`,
    },
    {
      label: t('Error rate'),
      value: `${formatNumber(todayErrorRate, locale)}%`,
      tone: todayErrorRate >= 5 ? 'destructive' : 'default',
    },
  ]

  const platformSnapshotItems = useMemo<PlatformSnapshotItem[]>(
    () => [
      {
        key: 'all-time-revenue',
        label: t('All-time Revenue'),
        value: formatMoney(platform?.all_time_revenue_money, locale),
        subtext: t('30d: {{amount}} · {{orders}} orders total', {
          amount: formatMoney(last30Days?.total_revenue_money, locale),
          orders: formatNumber(platform?.all_time_top_up_orders ?? 0, locale),
        }),
        icon: CreditCard,
      },
      {
        key: 'remaining-liability',
        label: t('Remaining User Balance'),
        value: formatQuotaValue(platform?.total_remaining_quota, locale),
        subtext: t('Excludes admin and disabled'),
        extraSubtexts: [
          t('7d active: {{amount}}', {
            amount: formatQuotaValue(
              platform?.active_7d_remaining_quota,
              locale
            ),
          }),
          t('14d active: {{amount}}', {
            amount: formatQuotaValue(
              platform?.active_14d_remaining_quota,
              locale
            ),
          }),
        ],
        icon: Wallet,
      },
      {
        key: 'all-time-consumed',
        label: t('All-time Consumption'),
        value: formatQuotaValue(platform?.total_consumed_quota, locale),
        subtext: t('30d: {{amount}}', {
          amount: formatQuotaValue(last30Days?.consume_quota, locale),
        }),
        icon: Flame,
      },
      {
        key: 'subscriptions',
        label: t('Active Subscriptions'),
        value: formatNumber(platform?.active_subscriptions ?? 0, locale),
        subtext: t('Today sub revenue: {{amount}}', {
          amount: formatMoney(today?.subscription_money, locale),
        }),
        icon: Users,
      },
      {
        key: 'channels',
        label: t('Healthy Channels'),
        value: `${formatNumber(platform?.enabled_channels ?? 0, locale)} / ${formatNumber(platform?.total_channels ?? 0, locale)}`,
        subtext: t('Enabled out of total channels'),
        icon: Radio,
      },
      {
        key: 'rebates',
        label: t('Referral Rebates'),
        value: formatQuotaValue(platform?.total_referral_rebate_quota, locale),
        subtext: t('Today: {{amount}}', {
          amount: formatQuotaValue(today?.referral_rebate_quota, locale),
        }),
        icon: Gift,
      },
    ],
    [last30Days, locale, platform, t, today]
  )

  return (
    <SectionPageLayout>
      <SectionPageLayout.Title>
        {t('Operations Dashboard')}
      </SectionPageLayout.Title>
      <SectionPageLayout.Description>
        {t(
          'Admin-only business overview of active users, registrations, revenue, and consumption.'
        )}
      </SectionPageLayout.Description>
      <SectionPageLayout.Actions>
        <div className='flex flex-wrap items-center gap-2'>
          <Tabs
            value={String(days)}
            onValueChange={(value) =>
              setDays(Number(value) as OperationsRangeDays)
            }
          >
            <TabsList>
              {RANGE_OPTIONS.map((option) => (
                <TabsTrigger
                  key={option}
                  value={String(option)}
                  className='px-2.5 text-xs'
                >
                  {t('{{count}}d', { count: option })}
                </TabsTrigger>
              ))}
            </TabsList>
          </Tabs>
          <Button
            variant='outline'
            size='sm'
            onClick={() => {
              forceRefreshRef.current = true
              void query.refetch()
              void queryClient.invalidateQueries({
                queryKey: ['admin-operations-channel-profit'],
              })
            }}
            disabled={query.isFetching}
          >
            <RefreshCw
              data-icon='inline-start'
              className={cn(query.isFetching && 'animate-spin')}
            />
            {t('Refresh')}
          </Button>
        </div>
      </SectionPageLayout.Actions>

      <SectionPageLayout.Content>
        {query.isError && !data ? (
          <ErrorState
            title={t('Failed to load operations dashboard')}
            onRetry={() => void query.refetch()}
          />
        ) : (
          <div className='space-y-4'>
            {data?.generated_at ? (
              <div className='text-muted-foreground flex flex-wrap items-center justify-between gap-2 text-xs'>
                <span>
                  {t('Today starts at {{time}}', {
                    time: formatTimestampToDate(data.today_start),
                  })}
                </span>
                <span>
                  {t('Last updated: {{time}}', {
                    time: formatTimestampToDate(data.generated_at),
                  })}
                </span>
              </div>
            ) : null}

            {/* Primary Today KPI Cards */}
            <StaggerContainer className='grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4'>
              <StaggerItem className='bg-card rounded-2xl border p-4 shadow-xs'>
                <StatCard
                  title={t("Today's Active Users")}
                  value={formatNumber(today?.active_users ?? 0, locale)}
                  description={t('Yesterday: {{value}}', {
                    value: formatNumber(yesterday?.active_users ?? 0, locale),
                  })}
                  icon={Activity}
                  tone='accent-1'
                  details={activeDetails}
                  loading={loading}
                  action={
                    !loading ? <DeltaBadge delta={activeDelta} /> : undefined
                  }
                />
              </StaggerItem>

              <StaggerItem className='bg-card rounded-2xl border p-4 shadow-xs'>
                <StatCard
                  title={t("Today's New Users")}
                  value={formatNumber(today?.new_users ?? 0, locale)}
                  description={t('Yesterday: {{value}}', {
                    value: formatNumber(yesterday?.new_users ?? 0, locale),
                  })}
                  icon={UserPlus}
                  tone='accent-2'
                  details={newUsersDetails}
                  loading={loading}
                  action={
                    !loading ? <DeltaBadge delta={newUsersDelta} /> : undefined
                  }
                />
              </StaggerItem>

              <StaggerItem className='bg-card rounded-2xl border p-4 shadow-xs'>
                <StatCard
                  title={t("Today's Revenue")}
                  value={formatMoney(today?.total_revenue_money, locale)}
                  description={t('Yesterday: {{value}}', {
                    value: formatMoney(yesterday?.total_revenue_money, locale),
                  })}
                  icon={CreditCard}
                  tone='accent-3'
                  details={revenueDetails}
                  loading={loading}
                  action={
                    !loading ? <DeltaBadge delta={revenueDelta} /> : undefined
                  }
                />
              </StaggerItem>

              <StaggerItem className='bg-card rounded-2xl border p-4 shadow-xs'>
                <StatCard
                  title={t("Today's Consumption")}
                  value={formatQuotaValue(today?.consume_quota, locale)}
                  description={t('Yesterday: {{value}}', {
                    value: formatQuotaValue(yesterday?.consume_quota, locale),
                  })}
                  icon={Flame}
                  tone='accent-1'
                  details={consumeDetails}
                  loading={loading}
                  action={
                    !loading ? <DeltaBadge delta={consumeDelta} /> : undefined
                  }
                />
              </StaggerItem>
            </StaggerContainer>

            {/* Platform Financial & Health Snapshot */}
            <FadeIn delay={0.04}>
              <div className='bg-card overflow-hidden rounded-2xl border shadow-xs'>
                <div className='border-b px-4 py-3 sm:px-5'>
                  <h3 className='text-sm font-semibold'>
                    {t('Platform Financial & Operations Snapshot')}
                  </h3>
                </div>
                <div className='divide-border/60 grid grid-cols-1 divide-y sm:grid-cols-2 sm:divide-x lg:grid-cols-3 xl:grid-cols-6 xl:divide-y-0'>
                  {platformSnapshotItems.map((item) => {
                    const Icon = item.icon
                    return (
                      <div
                        key={item.key}
                        className='flex min-w-0 flex-col gap-1.5 px-4 py-3.5'
                      >
                        <div className='text-muted-foreground flex items-center gap-1.5 text-xs font-medium'>
                          <Icon
                            className='size-3.5 shrink-0'
                            aria-hidden='true'
                          />
                          <span className='truncate'>{item.label}</span>
                        </div>
                        {loading ? (
                          <>
                            <Skeleton className='h-6 w-24' />
                            <Skeleton className='h-3.5 w-32' />
                          </>
                        ) : (
                          <>
                            <div
                              className='text-foreground truncate font-mono text-lg font-semibold tracking-tight tabular-nums'
                              title={item.value}
                            >
                              {item.value}
                            </div>
                            <div
                              className='text-muted-foreground truncate text-xs'
                              title={item.subtext}
                            >
                              {item.subtext}
                            </div>
                            {item.extraSubtexts?.map((line) => (
                              <div
                                key={line}
                                className='text-muted-foreground truncate text-xs'
                                title={line}
                              >
                                {line}
                              </div>
                            ))}
                          </>
                        )}
                      </div>
                    )
                  })}
                </div>
              </div>
            </FadeIn>

            {/* Channel Profit Summary (independent non-blocking query) */}
            <FadeIn delay={0.06}>
              <ChannelProfitPanel tzOffsetMinutes={tzOffsetMinutes} />
            </FadeIn>

            {/* Interactive Business Trend Chart */}
            <FadeIn delay={0.08}>
              <OperationsTrendChart
                points={data?.daily_trend ?? []}
                days={days}
                loading={loading}
              />
            </FadeIn>

            {/* Operational Breakdown Tables */}
            <FadeIn delay={0.12}>
              <OperationsBreakdowns
                topUsers={data?.top_users_today ?? []}
                topModels={data?.top_models_today ?? []}
                paymentBreakdown={data?.payment_breakdown ?? []}
                recentTopUps={data?.recent_top_ups ?? []}
                todayConsumeQuota={today?.consume_quota ?? 0}
                days={days}
                loading={loading}
              />
            </FadeIn>
          </div>
        )}
      </SectionPageLayout.Content>
    </SectionPageLayout>
  )
}
