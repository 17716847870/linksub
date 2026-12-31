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
import { afterEach, describe, expect, it } from 'vitest'

import {
  DEFAULT_CURRENCY_CONFIG,
  useSystemConfigStore,
} from '@/stores/system-config-store'

import type { Channel } from '../../types'
import {
  computeChannelProfit,
  formatSignedCurrencyFromUSD,
  isUpstreamUsageFreshToday,
} from '../channel-profit'
import { aggregateChannelsByTag } from '../channel-utils'

function makeChannel(overrides: Partial<Channel> = {}): Channel {
  return {
    id: 1,
    type: 59,
    key: '',
    status: 1,
    name: 'sub2api-1',
    created_time: 0,
    test_time: 0,
    response_time: 0,
    other: '',
    balance: 10,
    balance_updated_time: 0,
    models: 'gpt-4o',
    group: 'default',
    used_quota: 0,
    today_used_quota: 0,
    other_info: '',
    remark: '',
    max_input_tokens: 0,
    channel_info: {
      is_multi_key: false,
      multi_key_size: 0,
      multi_key_polling_index: 0,
      multi_key_mode: 'random',
    },
    settings: '{}',
    ...overrides,
  }
}

afterEach(() => {
  useSystemConfigStore.setState({ config: null })
})

describe('computeChannelProfit', () => {
  const nowMs = new Date(2026, 11, 14, 15, 30, 0).getTime()
  const todayTs = Math.floor(new Date(2026, 11, 14, 10, 0, 0).getTime() / 1000)
  const yesterdayTs = Math.floor(
    new Date(2026, 11, 13, 22, 0, 0).getTime() / 1000
  )

  it('computes today and history profit for a single channel with fresh upstream spend', () => {
    const ch = makeChannel({
      used_quota: 50_000_000, // $100
      today_used_quota: 10_000_000, // $20
      upstream_used: 62.5,
      upstream_today_used: 12.25,
      upstream_used_updated_time: todayTs,
    })

    const summary = computeChannelProfit(ch, 500_000, nowMs)
    expect(summary.today.siteUSD).toBeCloseTo(20)
    expect(summary.today.upstreamUSD).toBeCloseTo(12.25)
    expect(summary.today.profitUSD).toBeCloseTo(7.75)
    expect(summary.today.isStale).toBe(false)

    expect(summary.history.siteUSD).toBeCloseTo(100)
    expect(summary.history.upstreamUSD).toBeCloseTo(62.5)
    expect(summary.history.profitUSD).toBeCloseTo(37.5)
  })

  it('treats explicit zero upstream spend as valid while marking yesterday today-spend as stale', () => {
    const ch = makeChannel({
      used_quota: 2_500_000, // $5
      today_used_quota: 500_000, // $1
      upstream_used: 0,
      upstream_today_used: 15,
      upstream_used_updated_time: yesterdayTs,
    })

    const summary = computeChannelProfit(ch, 500_000, nowMs)
    expect(summary.history.upstreamUSD).toBe(0)
    expect(summary.history.profitUSD).toBeCloseTo(5)
    expect(summary.history.isStale).toBe(true)

    expect(summary.today.upstreamUSD).toBeNull()
    expect(summary.today.profitUSD).toBeNull()
    expect(summary.today.isStale).toBe(true)
  })

  it('marks tag history as stale when any synced child has prior-day upstream spend', () => {
    const freshChild = makeChannel({
      id: 20,
      tag: 'shunapi',
      used_quota: 5_000_000, // $10
      today_used_quota: 1_095_000, // $2.19
      upstream_used: 5,
      upstream_today_used: 1.12,
      upstream_used_updated_time: todayTs,
    })
    const staleChild = makeChannel({
      id: 21,
      tag: 'shunapi',
      used_quota: 50_000_000, // $100
      today_used_quota: 30_800_000, // $61.60
      upstream_used: 40,
      upstream_today_used: 6.61,
      upstream_used_updated_time: yesterdayTs,
    })

    const [tagRow] = aggregateChannelsByTag([freshChild, staleChild])
    const summary = computeChannelProfit(tagRow, 500_000, nowMs)

    expect(summary.today.syncedCount).toBe(1)
    expect(summary.today.matchedSiteUSD).toBeCloseTo(2.19)
    expect(summary.today.siteUSD).toBeCloseTo(63.79)
    expect(summary.today.profitUSD).toBeCloseTo(1.07)
    expect(summary.history.syncedCount).toBe(2)
    expect(summary.history.isStale).toBe(true)
  })

  it('computes tag aggregate profit strictly over synced children to avoid overstating profit', () => {
    const synced = makeChannel({
      id: 10,
      tag: 'pool-a',
      used_quota: 25_000_000, // $50
      today_used_quota: 5_000_000, // $10
      upstream_used: 30,
      upstream_today_used: 6,
      upstream_used_updated_time: todayTs,
    })
    const unsynced = makeChannel({
      id: 11,
      tag: 'pool-a',
      used_quota: 10_000_000, // $20
      today_used_quota: 2_000_000, // $4
      upstream_used: null,
      upstream_today_used: null,
      upstream_used_updated_time: 0,
    })

    const [tagRow] = aggregateChannelsByTag([synced, unsynced])
    const summary = computeChannelProfit(tagRow, 500_000, nowMs)

    expect(summary.history.siteUSD).toBeCloseTo(70)
    expect(summary.history.matchedSiteUSD).toBeCloseTo(50)
    expect(summary.history.upstreamUSD).toBeCloseTo(30)
    expect(summary.history.profitUSD).toBeCloseTo(20)
    expect(summary.history.syncedCount).toBe(1)
    expect(summary.history.totalCount).toBe(2)

    expect(summary.today.siteUSD).toBeCloseTo(14)
    expect(summary.today.matchedSiteUSD).toBeCloseTo(10)
    expect(summary.today.upstreamUSD).toBeCloseTo(6)
    expect(summary.today.profitUSD).toBeCloseTo(4)
    expect(summary.today.syncedCount).toBe(1)
  })

  it('checks local calendar date freshness for upstream today usage', () => {
    expect(isUpstreamUsageFreshToday(todayTs, nowMs)).toBe(true)
    expect(isUpstreamUsageFreshToday(yesterdayTs, nowMs)).toBe(false)
    expect(isUpstreamUsageFreshToday(0, nowMs)).toBe(false)
    expect(isUpstreamUsageFreshToday(undefined, nowMs)).toBe(false)
  })
})

describe('formatSignedCurrencyFromUSD', () => {
  it('prefixes positive values with + and preserves negative and zero formatting', () => {
    useSystemConfigStore.setState({
      config: {
        currency: {
          ...DEFAULT_CURRENCY_CONFIG,
          quotaDisplayType: 'CNY',
          usdExchangeRate: 7,
        },
      } as never,
    })

    expect(formatSignedCurrencyFromUSD(10, { locale: 'zh-CN' })).toBe('+¥70')
    expect(formatSignedCurrencyFromUSD(-5, { locale: 'zh-CN' })).toBe('-¥35')
    expect(formatSignedCurrencyFromUSD(0, { locale: 'zh-CN' })).toBe('¥0')
    expect(formatSignedCurrencyFromUSD(-1e-12, { locale: 'zh-CN' })).toBe('¥0')
    expect(formatSignedCurrencyFromUSD(null)).toBe('-')
  })
})
