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
import { useMemo } from 'react'
import { useTranslation } from 'react-i18next'

import {
  StaticDataTable,
  type StaticDataTableColumn,
} from '@/components/data-table'
import { Badge } from '@/components/ui/badge'
import { PanelWrapper } from '@/features/dashboard/components/ui/panel-wrapper'
import { toIntlLocale } from '@/i18n/languages'
import {
  formatCurrencyFromUSD,
  formatLocalCurrencyAmount,
  formatQuotaWithCurrency,
} from '@/lib/currency'
import {
  formatCompactNumber,
  formatNumber,
  formatTimestampToDate,
} from '@/lib/format'
import { cn } from '@/lib/utils'

import { computeSharePercent } from '../lib/charts'
import type {
  AdminOperationsPaymentStat,
  AdminOperationsRecentTopUp,
  AdminOperationsTopModel,
  AdminOperationsTopUser,
} from '../types'

interface OperationsBreakdownsProps {
  topUsers: AdminOperationsTopUser[]
  topModels: AdminOperationsTopModel[]
  paymentBreakdown: AdminOperationsPaymentStat[]
  recentTopUps: AdminOperationsRecentTopUp[]
  todayConsumeQuota: number
  days: number
  loading?: boolean
}

function formatUserDisplay(username: string, userId: number): string {
  if (!username) return `#${userId}`
  return `${username} (#${userId})`
}

function formatPaymentLabel(
  method: string,
  t: (key: string) => string
): string {
  const normalized = method.trim().toLowerCase()
  switch (normalized) {
    case 'alipay':
      return t('Alipay')
    case 'wxpay':
      return t('WeChat Pay')
    case 'stripe':
      return 'Stripe'
    case 'creem':
      return 'Creem'
    case 'waffo':
      return 'Waffo'
    case 'waffo_pancake':
      return 'Waffo Pancake'
    case 'redemption':
      return t('Redemption Code')
    case 'admin_adjust':
      return t('Admin Adjustment')
    case 'user.quota_add':
      return t('Admin Add')
    case 'user.quota_subtract':
      return t('Admin Subtract')
    case 'user.quota_override':
      return t('Admin Override')
    case '':
      return t('Unknown')
    default:
      return method
  }
}

function formatSourceBadgeLabel(
  source: string,
  t: (key: string) => string
): string {
  switch (source) {
    case 'subscription':
      return t('Subscription')
    case 'redemption':
      return t('Redemption')
    case 'admin_adjust':
      return t('Manual')
    default:
      return t('Top-up')
  }
}

export function OperationsBreakdowns(props: OperationsBreakdownsProps) {
  const { t, i18n } = useTranslation()
  const locale = toIntlLocale(i18n.resolvedLanguage || i18n.language)

  const totalPaymentMoney = useMemo(
    () =>
      props.paymentBreakdown.reduce(
        (sum, item) => sum + (Number(item.total_money) || 0),
        0
      ),
    [props.paymentBreakdown]
  )

  const topUserColumns = useMemo<
    StaticDataTableColumn<AdminOperationsTopUser>[]
  >(
    () => [
      {
        id: 'rank',
        header: '#',
        className: 'w-10 text-center',
        cellClassName: 'text-center font-mono text-xs text-muted-foreground',
        cell: (_row, index) => index + 1,
      },
      {
        id: 'user',
        header: t('User'),
        cellClassName: 'font-medium',
        cell: (row) => formatUserDisplay(row.username, row.user_id),
      },
      {
        id: 'consume',
        header: t('Consumed Quota'),
        className: 'text-right',
        cellClassName: 'text-right font-mono tabular-nums',
        cell: (row) =>
          formatQuotaWithCurrency(row.consume_quota, {
            locale,
            digitsLarge: 2,
            digitsSmall: 4,
            abbreviate: false,
          }),
      },
      {
        id: 'requests',
        header: t('Requests'),
        className: 'text-right',
        cellClassName: 'text-right font-mono tabular-nums',
        cell: (row) => formatNumber(row.request_count, locale),
      },
      {
        id: 'share',
        header: t('Share'),
        className: 'w-24 text-right',
        cellClassName: 'text-right font-mono text-xs tabular-nums',
        cell: (row) => {
          const share = computeSharePercent(
            row.consume_quota,
            props.todayConsumeQuota
          )
          return `${formatNumber(share, locale)}%`
        },
      },
    ],
    [locale, props.todayConsumeQuota, t]
  )

  const topModelColumns = useMemo<
    StaticDataTableColumn<AdminOperationsTopModel>[]
  >(
    () => [
      {
        id: 'rank',
        header: '#',
        className: 'w-10 text-center',
        cellClassName: 'text-center font-mono text-xs text-muted-foreground',
        cell: (_row, index) => index + 1,
      },
      {
        id: 'model',
        header: t('Model'),
        cellClassName: 'font-mono text-xs',
        cell: (row) => row.model_name,
      },
      {
        id: 'consume',
        header: t('Consumed Quota'),
        className: 'text-right',
        cellClassName: 'text-right font-mono tabular-nums',
        cell: (row) =>
          formatQuotaWithCurrency(row.consume_quota, {
            locale,
            digitsLarge: 2,
            digitsSmall: 4,
            abbreviate: false,
          }),
      },
      {
        id: 'requests',
        header: t('Requests'),
        className: 'text-right',
        cellClassName: 'text-right font-mono tabular-nums',
        cell: (row) => formatNumber(row.request_count, locale),
      },
      {
        id: 'users',
        header: t('Active Users'),
        className: 'text-right',
        cellClassName: 'text-right font-mono tabular-nums',
        cell: (row) => formatNumber(row.active_users, locale),
      },
      {
        id: 'tokens',
        header: t('Tokens'),
        className: 'text-right',
        cellClassName: 'text-right font-mono text-xs tabular-nums',
        cell: (row) => formatCompactNumber(row.total_tokens, locale),
      },
    ],
    [locale, t]
  )

  const paymentColumns = useMemo<
    StaticDataTableColumn<AdminOperationsPaymentStat>[]
  >(
    () => [
      {
        id: 'method',
        header: t('Channel'),
        cell: (row) => (
          <div className='flex items-center gap-2'>
            <span className='font-medium'>
              {formatPaymentLabel(row.payment_method, t)}
            </span>
            <Badge variant='secondary' className='text-[11px]'>
              {formatSourceBadgeLabel(row.source, t)}
            </Badge>
          </div>
        ),
      },
      {
        id: 'orders',
        header: t('Orders'),
        className: 'text-right',
        cellClassName: 'text-right font-mono tabular-nums',
        cell: (row) => formatNumber(row.order_count, locale),
      },
      {
        id: 'money',
        header: t('Revenue'),
        className: 'text-right',
        cellClassName: 'text-right font-mono font-semibold tabular-nums',
        cell: (row) => (
          <span className={cn(row.total_money < 0 && 'text-destructive')}>
            {formatLocalCurrencyAmount(row.total_money, {
              locale,
              digitsLarge: 2,
              digitsSmall: 2,
              abbreviate: false,
            })}
          </span>
        ),
      },
      {
        id: 'share',
        header: t('Share'),
        className: 'w-24 text-right',
        cellClassName: 'text-right font-mono text-xs tabular-nums',
        cell: (row) => {
          const share = computeSharePercent(row.total_money, totalPaymentMoney)
          return `${formatNumber(share, locale)}%`
        },
      },
    ],
    [locale, t, totalPaymentMoney]
  )

  const recentTopUpColumns = useMemo<
    StaticDataTableColumn<AdminOperationsRecentTopUp>[]
  >(
    () => [
      {
        id: 'user',
        header: t('User'),
        cellClassName: 'font-medium',
        cell: (row) => formatUserDisplay(row.username, row.user_id),
      },
      {
        id: 'method',
        header: t('Channel'),
        cell: (row) => (
          <div className='flex items-center gap-1.5'>
            <span className='text-xs'>
              {formatPaymentLabel(row.payment_method, t)}
            </span>
            <Badge variant='outline' className='text-[10px]'>
              {formatSourceBadgeLabel(row.source, t)}
            </Badge>
          </div>
        ),
      },
      {
        id: 'money',
        header: t('Amount'),
        className: 'text-right',
        cellClassName: 'text-right font-mono font-semibold tabular-nums',
        cell: (row) => (
          <span className={cn(row.money < 0 && 'text-destructive')}>
            {formatLocalCurrencyAmount(row.money, {
              locale,
              digitsLarge: 2,
              digitsSmall: 2,
              abbreviate: false,
            })}
          </span>
        ),
      },
      {
        id: 'credit',
        header: t('Credited'),
        className: 'text-right',
        cellClassName: 'text-right font-mono text-xs tabular-nums',
        cell: (row) => {
          if (row.source === 'topup' && row.amount > 0) {
            return formatCurrencyFromUSD(row.amount, {
              locale,
              digitsLarge: 2,
              digitsSmall: 2,
              abbreviate: false,
            })
          }
          if (typeof row.quota === 'number' && row.quota !== 0) {
            return formatQuotaWithCurrency(row.quota, {
              locale,
              digitsLarge: 2,
              digitsSmall: 4,
              abbreviate: false,
            })
          }
          return '-'
        },
      },
      {
        id: 'time',
        header: t('Time'),
        className: 'text-right',
        cellClassName:
          'text-right font-mono text-xs text-muted-foreground tabular-nums',
        cell: (row) => formatTimestampToDate(row.completed_at),
      },
    ],
    [locale, t]
  )

  return (
    <div className='grid grid-cols-1 gap-4 xl:grid-cols-2'>
      <PanelWrapper
        title={t('Top Consuming Users Today')}
        description={t('Ranked by today consumed quota')}
        loading={props.loading}
        empty={!props.loading && props.topUsers.length === 0}
        emptyMessage={t('No consumption recorded today')}
        height='h-56'
        contentClassName='p-0 sm:p-0'
      >
        <StaticDataTable
          columns={topUserColumns}
          data={props.topUsers}
          getRowKey={(row) => row.user_id}
          containerProps={{
            tabIndex: 0,
            role: 'region',
            'aria-label': t('Top Consuming Users Today'),
          }}
        />
      </PanelWrapper>

      <PanelWrapper
        title={t('Top Models Today')}
        description={t('Ranked by today consumed quota and active users')}
        loading={props.loading}
        empty={!props.loading && props.topModels.length === 0}
        emptyMessage={t('No model usage recorded today')}
        height='h-56'
        contentClassName='p-0 sm:p-0'
      >
        <StaticDataTable
          columns={topModelColumns}
          data={props.topModels}
          getRowKey={(row) => row.model_name}
          containerProps={{
            tabIndex: 0,
            role: 'region',
            'aria-label': t('Top Models Today'),
          }}
        />
      </PanelWrapper>

      <PanelWrapper
        title={t('Revenue by Channel')}
        description={t(
          'Online payments, redemptions, and admin adjustments in last {{days}} days',
          {
            days: props.days,
          }
        )}
        loading={props.loading}
        empty={!props.loading && props.paymentBreakdown.length === 0}
        emptyMessage={t('No revenue recorded in this period')}
        height='h-56'
        contentClassName='p-0 sm:p-0'
      >
        <StaticDataTable
          columns={paymentColumns}
          data={props.paymentBreakdown}
          getRowKey={(row) => `${row.source}-${row.payment_method}`}
          containerProps={{
            tabIndex: 0,
            role: 'region',
            'aria-label': t('Revenue by Channel'),
          }}
        />
      </PanelWrapper>

      <PanelWrapper
        title={t('Recent Revenue Records')}
        description={t(
          'Latest completed top-ups, subscriptions, redemptions, and admin adjustments'
        )}
        loading={props.loading}
        empty={!props.loading && props.recentTopUps.length === 0}
        emptyMessage={t('No revenue records yet')}
        height='h-56'
        contentClassName='p-0 sm:p-0'
      >
        <StaticDataTable
          columns={recentTopUpColumns}
          data={props.recentTopUps}
          getRowKey={(row) => `${row.source}-${row.id}`}
          containerProps={{
            tabIndex: 0,
            role: 'region',
            'aria-label': t('Recent Revenue Records'),
          }}
        />
      </PanelWrapper>
    </div>
  )
}
