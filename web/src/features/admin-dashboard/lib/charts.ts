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
import type { ICommonChartSpec } from '@visactor/vchart'
import type { TFunction } from 'i18next'

import { getDashboardChartColors } from '@/features/dashboard/lib/charts'
import {
  formatLocalCurrencyAmount,
  formatQuotaWithCurrency,
} from '@/lib/currency'
import {
  formatCompactNumber,
  formatNumber,
  quotaUnitsToDollars,
} from '@/lib/format'

import type { AdminOperationsDailyPoint, OperationsTrendTab } from '../types'

export interface DayOverDayDelta {
  direction: 'up' | 'down' | 'flat'
  label: string
}

export function computeDayOverDayDelta(
  current: number,
  previous: number,
  locale?: string
): DayOverDayDelta {
  if (current === previous) {
    return { direction: 'flat', label: '0%' }
  }
  if (previous <= 0) {
    if (current > 0) {
      return { direction: 'up', label: '+100%' }
    }
    return { direction: 'flat', label: '0%' }
  }
  const pct = ((current - previous) / previous) * 100
  const formatted = new Intl.NumberFormat(locale, {
    maximumFractionDigits: 1,
    signDisplay: 'exceptZero',
  }).format(pct)
  if (pct > 0) {
    return { direction: 'up', label: `${formatted}%` }
  }
  if (pct < 0) {
    return { direction: 'down', label: `${formatted}%` }
  }
  return { direction: 'flat', label: '0%' }
}

export function computeErrorRatePercent(
  requests: number,
  errors: number
): number {
  const total = requests + errors
  if (total <= 0) return 0
  return (errors / total) * 100
}

export function computeSharePercent(part: number, total: number): number {
  if (total <= 0 || part <= 0) return 0
  return Math.min(100, (part / total) * 100)
}

function formatShortDate(date: string): string {
  const parts = date.split('-')
  if (parts.length === 3) {
    return `${parts[1]}-${parts[2]}`
  }
  return date
}

export function buildOperationsTrendSpec(args: {
  tab: OperationsTrendTab
  points: AdminOperationsDailyPoint[]
  t: TFunction
  locale: string | undefined
}): ICommonChartSpec {
  const colors = getDashboardChartColors(4)
  const primaryColor = colors[0] ?? '#3b82f6'
  const secondaryColor = colors[1] ?? '#10b981'

  const rows = args.points.map((point) => {
    const topUpMoney = Number(point.top_up_money) || 0
    const subscriptionMoney = Number(point.subscription_money) || 0
    return {
      date: formatShortDate(point.date),
      fullDate: point.date,
      revenueMoney: Number(point.total_revenue_money) || 0,
      topUpMoney,
      subscriptionMoney,
      onlinePaidMoney: topUpMoney + subscriptionMoney,
      redemptionMoney: Number(point.redemption_money) || 0,
      adminAdjustMoney: Number(point.admin_adjust_money) || 0,
      orderCount: Number(point.order_count) || 0,
      consumeQuota: Number(point.consume_quota) || 0,
      consumeDisplay: quotaUnitsToDollars(Number(point.consume_quota) || 0),
      requestCount: Number(point.request_count) || 0,
      activeUsers: Number(point.active_users) || 0,
      newUsers: Number(point.new_users) || 0,
    }
  })

  if (args.tab === 'revenue') {
    const revenueLabel = args.t('Revenue')
    const onlinePaidLabel = args.t('Online Paid')
    const redemptionLabel = args.t('Redemption Code')
    const adminAdjustLabel = args.t('Admin Adjustment')
    const ordersLabel = args.t('Orders')
    const formatMoneyTooltip = (val: unknown) =>
      formatLocalCurrencyAmount(Number(val ?? 0), {
        locale: args.locale,
        digitsLarge: 2,
        digitsSmall: 2,
        abbreviate: false,
      })
    return {
      type: 'common',
      data: [
        { id: 'barData', values: rows },
        { id: 'lineData', values: rows },
      ],
      series: [
        {
          type: 'bar',
          id: 'revenueBar',
          dataId: 'barData',
          xField: 'date',
          yField: 'revenueMoney',
          seriesField: undefined,
          bar: {
            style: {
              fill: primaryColor,
              cornerRadius: [4, 4, 0, 0],
            },
          },
          tooltip: {
            mark: {
              content: [
                {
                  key: revenueLabel,
                  value: (datum?: Record<string, unknown>) =>
                    formatMoneyTooltip(datum?.revenueMoney),
                },
              ],
            },
          },
        },
        {
          type: 'line',
          id: 'ordersLine',
          dataId: 'lineData',
          xField: 'date',
          yField: 'orderCount',
          line: {
            style: {
              stroke: secondaryColor,
              lineWidth: 2,
            },
          },
          point: {
            style: {
              fill: secondaryColor,
              size: 4,
            },
          },
          tooltip: {
            mark: {
              content: [
                {
                  key: ordersLabel,
                  value: (datum?: Record<string, unknown>) =>
                    formatNumber(Number(datum?.orderCount ?? 0), args.locale),
                },
              ],
            },
          },
        },
      ],
      axes: [
        { orient: 'bottom', type: 'band' },
        {
          orient: 'left',
          seriesId: ['revenueBar'],
          label: {
            formatMethod: (val: string | string[]) =>
              formatLocalCurrencyAmount(Number(val), {
                locale: args.locale,
                compact: true,
              }),
          },
        },
        {
          orient: 'right',
          seriesId: ['ordersLine'],
          grid: { visible: false },
          label: {
            formatMethod: (val: string | string[]) =>
              formatCompactNumber(Number(val), args.locale),
          },
        },
      ],
      legends: {
        visible: true,
        orient: 'bottom',
        data: () => [
          {
            label: revenueLabel,
            shape: { fill: primaryColor, symbolType: 'square' },
          },
          {
            label: ordersLabel,
            shape: { fill: secondaryColor, symbolType: 'circle' },
          },
        ],
      },
      tooltip: {
        dimension: {
          title: {
            value: (datum?: Record<string, unknown>) =>
              String(datum?.fullDate ?? datum?.date ?? ''),
          },
          content: [
            {
              key: revenueLabel,
              value: (datum?: Record<string, unknown>) =>
                formatMoneyTooltip(datum?.revenueMoney),
            },
            {
              key: onlinePaidLabel,
              value: (datum?: Record<string, unknown>) =>
                formatMoneyTooltip(datum?.onlinePaidMoney),
            },
            {
              key: redemptionLabel,
              value: (datum?: Record<string, unknown>) =>
                formatMoneyTooltip(datum?.redemptionMoney),
            },
            {
              key: adminAdjustLabel,
              value: (datum?: Record<string, unknown>) =>
                formatMoneyTooltip(datum?.adminAdjustMoney),
            },
            {
              key: ordersLabel,
              value: (datum?: Record<string, unknown>) =>
                formatNumber(Number(datum?.orderCount ?? 0), args.locale),
            },
          ],
        },
      },
      crosshair: {
        xField: { visible: true },
      },
    }
  }

  if (args.tab === 'consumption') {
    const consumeLabel = args.t('Consumed Quota')
    const requestsLabel = args.t('Requests')
    return {
      type: 'common',
      data: [
        { id: 'barData', values: rows },
        { id: 'lineData', values: rows },
      ],
      series: [
        {
          type: 'bar',
          id: 'consumeBar',
          dataId: 'barData',
          xField: 'date',
          yField: 'consumeDisplay',
          bar: {
            style: {
              fill: primaryColor,
              cornerRadius: [4, 4, 0, 0],
            },
          },
        },
        {
          type: 'line',
          id: 'requestsLine',
          dataId: 'lineData',
          xField: 'date',
          yField: 'requestCount',
          line: {
            style: {
              stroke: secondaryColor,
              lineWidth: 2,
            },
          },
          point: {
            style: {
              fill: secondaryColor,
              size: 4,
            },
          },
        },
      ],
      axes: [
        { orient: 'bottom', type: 'band' },
        {
          orient: 'left',
          seriesId: ['consumeBar'],
          label: {
            formatMethod: (val: string | string[]) =>
              formatCompactNumber(Number(val), args.locale),
          },
        },
        {
          orient: 'right',
          seriesId: ['requestsLine'],
          grid: { visible: false },
          label: {
            formatMethod: (val: string | string[]) =>
              formatCompactNumber(Number(val), args.locale),
          },
        },
      ],
      legends: {
        visible: true,
        orient: 'bottom',
        data: () => [
          {
            label: consumeLabel,
            shape: { fill: primaryColor, symbolType: 'square' },
          },
          {
            label: requestsLabel,
            shape: { fill: secondaryColor, symbolType: 'circle' },
          },
        ],
      },
      tooltip: {
        dimension: {
          title: {
            value: (datum?: Record<string, unknown>) =>
              String(datum?.fullDate ?? datum?.date ?? ''),
          },
          content: [
            {
              key: consumeLabel,
              value: (datum?: Record<string, unknown>) =>
                formatQuotaWithCurrency(Number(datum?.consumeQuota ?? 0), {
                  locale: args.locale,
                  digitsLarge: 2,
                  digitsSmall: 4,
                  abbreviate: false,
                }),
            },
            {
              key: requestsLabel,
              value: (datum?: Record<string, unknown>) =>
                formatNumber(Number(datum?.requestCount ?? 0), args.locale),
            },
          ],
        },
      },
      crosshair: {
        xField: { visible: true },
      },
    }
  }

  const activeLabel = args.t('Active Users')
  const newUsersLabel = args.t('New Users')
  return {
    type: 'common',
    data: [
      { id: 'barData', values: rows },
      { id: 'lineData', values: rows },
    ],
    series: [
      {
        type: 'bar',
        id: 'newUsersBar',
        dataId: 'barData',
        xField: 'date',
        yField: 'newUsers',
        bar: {
          style: {
            fill: secondaryColor,
            cornerRadius: [4, 4, 0, 0],
          },
        },
      },
      {
        type: 'line',
        id: 'activeUsersLine',
        dataId: 'lineData',
        xField: 'date',
        yField: 'activeUsers',
        line: {
          style: {
            stroke: primaryColor,
            lineWidth: 2.5,
          },
        },
        point: {
          style: {
            fill: primaryColor,
            size: 4,
          },
        },
      },
    ],
    axes: [
      { orient: 'bottom', type: 'band' },
      {
        orient: 'left',
        seriesId: ['newUsersBar', 'activeUsersLine'],
        label: {
          formatMethod: (val: string | string[]) =>
            formatCompactNumber(Number(val), args.locale),
        },
      },
    ],
    legends: {
      visible: true,
      orient: 'bottom',
      data: () => [
        {
          label: activeLabel,
          shape: { fill: primaryColor, symbolType: 'circle' },
        },
        {
          label: newUsersLabel,
          shape: { fill: secondaryColor, symbolType: 'square' },
        },
      ],
    },
    tooltip: {
      dimension: {
        title: {
          value: (datum?: Record<string, unknown>) =>
            String(datum?.fullDate ?? datum?.date ?? ''),
        },
        content: [
          {
            key: activeLabel,
            value: (datum?: Record<string, unknown>) =>
              formatNumber(Number(datum?.activeUsers ?? 0), args.locale),
          },
          {
            key: newUsersLabel,
            value: (datum?: Record<string, unknown>) =>
              formatNumber(Number(datum?.newUsers ?? 0), args.locale),
          },
        ],
      },
    },
    crosshair: {
      xField: { visible: true },
    },
  }
}
