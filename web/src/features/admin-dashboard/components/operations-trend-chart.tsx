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
import { VChart } from '@visactor/react-vchart'
import { useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { Skeleton } from '@/components/ui/skeleton'
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { useTheme } from '@/context/theme-provider'
import { PanelWrapper } from '@/features/dashboard/components/ui/panel-wrapper'
import { toIntlLocale } from '@/i18n/languages'
import {
  formatLocalCurrencyAmount,
  formatQuotaWithCurrency,
} from '@/lib/currency'
import { formatNumber } from '@/lib/format'
import { VCHART_OPTION } from '@/lib/vchart'

import { buildOperationsTrendSpec } from '../lib/charts'
import type { AdminOperationsDailyPoint, OperationsTrendTab } from '../types'

let themeManagerPromise: Promise<
  (typeof import('@visactor/vchart'))['ThemeManager']
> | null = null

interface OperationsTrendChartProps {
  points: AdminOperationsDailyPoint[]
  days: number
  loading?: boolean
}

export function OperationsTrendChart(props: OperationsTrendChartProps) {
  const { t, i18n } = useTranslation()
  const locale = toIntlLocale(i18n.resolvedLanguage || i18n.language)
  const { resolvedTheme } = useTheme()
  const [activeTab, setActiveTab] = useState<OperationsTrendTab>('revenue')
  const [themeReady, setThemeReady] = useState(false)

  useEffect(() => {
    let cancelled = false
    const updateTheme = async () => {
      setThemeReady(false)
      if (!themeManagerPromise) {
        themeManagerPromise = import('@visactor/vchart').then(
          (m) => m.ThemeManager
        )
      }
      const ThemeManager = await themeManagerPromise
      if (cancelled) return
      ThemeManager.setCurrentTheme(resolvedTheme === 'dark' ? 'dark' : 'light')
      setThemeReady(true)
    }
    void updateTheme()
    return () => {
      cancelled = true
    }
  }, [resolvedTheme])

  const periodTotals = useMemo(() => {
    let revenue = 0
    let orders = 0
    let consumeQuota = 0
    let requests = 0
    let newUsers = 0
    let peakActiveUsers = 0
    for (const point of props.points) {
      revenue += Number(point.total_revenue_money) || 0
      orders += Number(point.order_count) || 0
      consumeQuota += Number(point.consume_quota) || 0
      requests += Number(point.request_count) || 0
      newUsers += Number(point.new_users) || 0
      peakActiveUsers = Math.max(
        peakActiveUsers,
        Number(point.active_users) || 0
      )
    }
    return {
      revenue,
      orders,
      consumeQuota,
      requests,
      newUsers,
      peakActiveUsers,
    }
  }, [props.points])

  const spec = useMemo(
    () =>
      buildOperationsTrendSpec({
        tab: activeTab,
        points: props.points,
        t,
        locale,
      }),
    [activeTab, props.points, t, locale]
  )

  const summaryText = useMemo(() => {
    if (activeTab === 'revenue') {
      return t('{{days}}-day revenue: {{revenue}} ({{orders}} orders)', {
        days: props.days,
        revenue: formatLocalCurrencyAmount(periodTotals.revenue, {
          locale,
          digitsLarge: 2,
          digitsSmall: 2,
          abbreviate: false,
        }),
        orders: formatNumber(periodTotals.orders, locale),
      })
    }
    if (activeTab === 'consumption') {
      return t('{{days}}-day consumption: {{quota}} ({{requests}} requests)', {
        days: props.days,
        quota: formatQuotaWithCurrency(periodTotals.consumeQuota, {
          locale,
          digitsLarge: 2,
          digitsSmall: 4,
          abbreviate: false,
        }),
        requests: formatNumber(periodTotals.requests, locale),
      })
    }
    return t('{{days}}-day new users: {{newUsers}} · Peak DAU: {{peakDau}}', {
      days: props.days,
      newUsers: formatNumber(periodTotals.newUsers, locale),
      peakDau: formatNumber(periodTotals.peakActiveUsers, locale),
    })
  }, [activeTab, locale, periodTotals, props.days, t])

  return (
    <PanelWrapper
      title={t('Business Trend')}
      description={summaryText}
      loading={props.loading}
      empty={!props.loading && props.points.length === 0}
      height='h-80'
      headerActions={
        <Tabs
          value={activeTab}
          onValueChange={(value) => setActiveTab(value as OperationsTrendTab)}
        >
          <TabsList>
            <TabsTrigger value='revenue' className='px-2.5 text-xs'>
              {t('Revenue')}
            </TabsTrigger>
            <TabsTrigger value='consumption' className='px-2.5 text-xs'>
              {t('Consumption')}
            </TabsTrigger>
            <TabsTrigger value='users' className='px-2.5 text-xs'>
              {t('Users')}
            </TabsTrigger>
          </TabsList>
        </Tabs>
      }
    >
      <div className='h-80 w-full'>
        {themeReady ? (
          <VChart
            key={`admin-ops-${activeTab}-${props.days}-${resolvedTheme}`}
            spec={{
              ...spec,
              theme: resolvedTheme === 'dark' ? 'dark' : 'light',
              background: 'transparent',
            }}
            option={VCHART_OPTION}
          />
        ) : (
          <Skeleton className='size-full' />
        )}
      </div>
    </PanelWrapper>
  )
}
