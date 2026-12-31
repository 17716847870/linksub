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
  formatCurrencyFromUSD,
  type CurrencyFormatOptions,
} from '@/lib/currency'

import type { Channel } from '../types'
import { isTagAggregateRow, type TagRow } from './channel-utils'

export interface ChannelProfitPeriod {
  /** Total site billed amount (in system USD) for this channel or tag group */
  siteUSD: number
  /** Upstream spend (in USD), or null if unavailable/stale */
  upstreamUSD: number | null
  /** Site billed amount (in system USD) across channels that have upstream spend */
  matchedSiteUSD: number
  /** Profit = matchedSiteUSD - upstreamUSD, or null when upstreamUSD is null */
  profitUSD: number | null
  /** Count of channels with valid upstream spend data */
  syncedCount: number
  /** Total channels represented (1 for a regular channel, children.length for a tag row) */
  totalCount: number
  /** True when upstream today spend exists in DB but was fetched on an earlier day */
  isStale: boolean
}

export interface ChannelProfitSummary {
  today: ChannelProfitPeriod
  history: ChannelProfitPeriod
  updatedTime: number
}

const DEFAULT_QUOTA_PER_UNIT = 500000
const ZERO_EPSILON = 1e-9

/**
 * Returns true if the Unix timestamp (seconds) falls on the same local
 * calendar date as `nowMs`.
 */
export function isUpstreamUsageFreshToday(
  updatedTime: number | null | undefined,
  nowMs: number = Date.now()
): boolean {
  if (!updatedTime || updatedTime <= 0) {
    return false
  }
  const updated = new Date(updatedTime * 1000)
  const now = new Date(nowMs)
  return (
    updated.getFullYear() === now.getFullYear() &&
    updated.getMonth() === now.getMonth() &&
    updated.getDate() === now.getDate()
  )
}

function isValidSpend(value: number | null | undefined): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0
}

/**
 * Compute site sales vs upstream spend and resulting profit for Today and History.
 * For tag aggregate rows, profit is calculated strictly over children that have
 * upstream spend data so unqueried children never overstate profit.
 */
export function computeChannelProfit(
  row: Channel | TagRow,
  quotaPerUnit: number = DEFAULT_QUOTA_PER_UNIT,
  nowMs: number = Date.now()
): ChannelProfitSummary {
  const unit = quotaPerUnit > 0 ? quotaPerUnit : DEFAULT_QUOTA_PER_UNIT

  if (isTagAggregateRow(row)) {
    const totalCount = row.children.length
    let historySiteQuota = 0
    let historyMatchedSiteQuota = 0
    let historyUpstream = 0
    let historySyncedCount = 0
    let historyHasStale = false

    let todaySiteQuota = 0
    let todayMatchedSiteQuota = 0
    let todayUpstream = 0
    let todaySyncedCount = 0
    let todayHasStale = false
    let updatedTime = 0

    for (const child of row.children) {
      const childHistoryQuota = child.used_quota || 0
      const childTodayQuota = child.today_used_quota || 0
      const childUpdated = child.upstream_used_updated_time || 0

      historySiteQuota += childHistoryQuota
      todaySiteQuota += childTodayQuota
      if (childUpdated > updatedTime) {
        updatedTime = childUpdated
      }

      if (isValidSpend(child.upstream_used)) {
        historyUpstream += child.upstream_used
        historyMatchedSiteQuota += childHistoryQuota
        historySyncedCount += 1
        if (!isUpstreamUsageFreshToday(childUpdated, nowMs)) {
          historyHasStale = true
        }
      }

      if (isValidSpend(child.upstream_today_used)) {
        if (isUpstreamUsageFreshToday(childUpdated, nowMs)) {
          todayUpstream += child.upstream_today_used
          todayMatchedSiteQuota += childTodayQuota
          todaySyncedCount += 1
        } else {
          todayHasStale = true
        }
      }
    }

    const historySiteUSD = historySiteQuota / unit
    const historyMatchedSiteUSD = historyMatchedSiteQuota / unit
    const historyUpstreamUSD = historySyncedCount > 0 ? historyUpstream : null
    const historyProfitUSD =
      historyUpstreamUSD !== null
        ? historyMatchedSiteUSD - historyUpstreamUSD
        : null

    const todaySiteUSD = todaySiteQuota / unit
    const todayMatchedSiteUSD = todayMatchedSiteQuota / unit
    const todayUpstreamUSD = todaySyncedCount > 0 ? todayUpstream : null
    const todayProfitUSD =
      todayUpstreamUSD !== null ? todayMatchedSiteUSD - todayUpstreamUSD : null

    return {
      today: {
        siteUSD: todaySiteUSD,
        upstreamUSD: todayUpstreamUSD,
        matchedSiteUSD: todayMatchedSiteUSD,
        profitUSD: todayProfitUSD,
        syncedCount: todaySyncedCount,
        totalCount,
        isStale: todaySyncedCount === 0 && todayHasStale,
      },
      history: {
        siteUSD: historySiteUSD,
        upstreamUSD: historyUpstreamUSD,
        matchedSiteUSD: historyMatchedSiteUSD,
        profitUSD: historyProfitUSD,
        syncedCount: historySyncedCount,
        totalCount,
        isStale: historyHasStale,
      },
      updatedTime,
    }
  }

  const updatedTime = row.upstream_used_updated_time || 0
  const historySiteUSD = (row.used_quota || 0) / unit
  const hasHistoryUpstream = isValidSpend(row.upstream_used)
  const historyUpstreamUSD = hasHistoryUpstream ? row.upstream_used : null
  const historyProfitUSD =
    historyUpstreamUSD !== null ? historySiteUSD - historyUpstreamUSD : null

  const todaySiteUSD = (row.today_used_quota || 0) / unit
  const hasTodayRaw = isValidSpend(row.upstream_today_used)
  const isTodayFresh =
    hasTodayRaw && isUpstreamUsageFreshToday(updatedTime, nowMs)
  const todayUpstreamUSD = isTodayFresh ? row.upstream_today_used : null
  const todayProfitUSD =
    todayUpstreamUSD !== null ? todaySiteUSD - todayUpstreamUSD : null

  return {
    today: {
      siteUSD: todaySiteUSD,
      upstreamUSD: todayUpstreamUSD,
      matchedSiteUSD: isTodayFresh ? todaySiteUSD : 0,
      profitUSD: todayProfitUSD,
      syncedCount: isTodayFresh ? 1 : 0,
      totalCount: 1,
      isStale: hasTodayRaw && !isTodayFresh,
    },
    history: {
      siteUSD: historySiteUSD,
      upstreamUSD: historyUpstreamUSD,
      matchedSiteUSD: hasHistoryUpstream ? historySiteUSD : 0,
      profitUSD: historyProfitUSD,
      syncedCount: hasHistoryUpstream ? 1 : 0,
      totalCount: 1,
      isStale:
        hasHistoryUpstream && !isUpstreamUsageFreshToday(updatedTime, nowMs),
    },
    updatedTime,
  }
}

/**
 * Format a USD profit/loss delta using the system currency configuration,
 * prefixing positive amounts with "+".
 */
export function formatSignedCurrencyFromUSD(
  amountUSD: number | null | undefined,
  options?: CurrencyFormatOptions
): string {
  if (amountUSD == null || Number.isNaN(amountUSD)) {
    return '-'
  }
  if (Math.abs(amountUSD) < ZERO_EPSILON) {
    return formatCurrencyFromUSD(0, options)
  }
  if (amountUSD > 0) {
    return `+${formatCurrencyFromUSD(amountUSD, options)}`
  }
  return formatCurrencyFromUSD(amountUSD, options)
}

export function getProfitToneClass(profitUSD: number | null): string {
  if (profitUSD === null || Math.abs(profitUSD) < ZERO_EPSILON) {
    return 'text-muted-foreground'
  }
  return profitUSD > 0 ? 'text-success' : 'text-destructive'
}
