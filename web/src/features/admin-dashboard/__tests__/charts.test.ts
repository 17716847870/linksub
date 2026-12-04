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
import type { TFunction } from 'i18next'
import { describe, expect, test } from 'vitest'

import {
  buildOperationsTrendSpec,
  computeDayOverDayDelta,
  computeErrorRatePercent,
  computeSharePercent,
} from '../lib/charts'
import type { AdminOperationsDailyPoint } from '../types'

const identityT = ((key: string) => key) as unknown as TFunction

const SAMPLE_POINTS: AdminOperationsDailyPoint[] = [
  {
    date: '2026-12-03',
    timestamp: 1796227200,
    active_users: 12,
    new_users: 4,
    top_up_money: 120,
    subscription_money: 20,
    total_revenue_money: 140,
    order_count: 5,
    redemption_quota: 50000,
    consume_quota: 250000,
    request_count: 80,
    error_count: 2,
    total_tokens: 120000,
  },
  {
    date: '2026-12-04',
    timestamp: 1796313600,
    active_users: 18,
    new_users: 6,
    top_up_money: 200,
    subscription_money: 40,
    total_revenue_money: 240,
    order_count: 8,
    redemption_quota: 100000,
    consume_quota: 500000,
    request_count: 140,
    error_count: 1,
    total_tokens: 260000,
  },
]

describe('admin operations metrics helpers', () => {
  test('computeDayOverDayDelta handles growth, decline, flat, and zero baseline', () => {
    expect(computeDayOverDayDelta(150, 100, 'en-US')).toEqual({
      direction: 'up',
      label: '+50%',
    })
    expect(computeDayOverDayDelta(75, 100, 'en-US')).toEqual({
      direction: 'down',
      label: '-25%',
    })
    expect(computeDayOverDayDelta(10, 10, 'en-US')).toEqual({
      direction: 'flat',
      label: '0%',
    })
    expect(computeDayOverDayDelta(5, 0, 'en-US')).toEqual({
      direction: 'up',
      label: '+100%',
    })
    expect(computeDayOverDayDelta(0, 0, 'en-US')).toEqual({
      direction: 'flat',
      label: '0%',
    })
  })

  test('computeErrorRatePercent and computeSharePercent guard zero totals', () => {
    expect(computeErrorRatePercent(0, 0)).toBe(0)
    expect(computeErrorRatePercent(95, 5)).toBeCloseTo(5, 5)
    expect(computeSharePercent(25, 0)).toBe(0)
    expect(computeSharePercent(25, 100)).toBe(25)
    expect(computeSharePercent(150, 100)).toBe(100)
  })

  test('buildOperationsTrendSpec builds valid dual-series specs for all tabs', () => {
    for (const tab of ['revenue', 'consumption', 'users'] as const) {
      const spec = buildOperationsTrendSpec({
        tab,
        points: SAMPLE_POINTS,
        t: identityT,
        locale: 'zh-CN',
      })
      expect(spec.type).toBe('common')
      expect(spec.series).toHaveLength(2)
      const dataEntries = spec.data as Array<{
        id: string
        values: Array<{ date: string }>
      }>
      expect(dataEntries[0].values.map((row) => row.date)).toEqual([
        '12-03',
        '12-04',
      ])
    }
  })
})
