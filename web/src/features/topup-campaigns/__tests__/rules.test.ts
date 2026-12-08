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
import { beforeEach, describe, expect, it } from 'vitest'

import { useSystemConfigStore } from '@/stores/system-config-store'

import {
  createEmptyRuleDraft,
  formatCampaignRuleSummary,
  getCampaignNextTransitionDelayMs,
  getCampaignRuntimeStatus,
  ruleToDraft,
  validateCampaignDrafts,
} from '../lib/rules'
import { TOPUP_CAMPAIGN_STATUS } from '../types'

const identityT = ((key: string, opts?: Record<string, unknown>) => {
  if (!opts) return key
  return key.replaceAll(/\{\{(\w+)\}\}/g, (_, k) => String(opts[k] ?? ''))
}) as unknown as TFunction

describe('top-up campaign rules', () => {
  beforeEach(() => {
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
  })

  it('validates exact and non-overlapping range drafts including 2-decimal percentages', () => {
    const exact10 = {
      ...createEmptyRuleDraft('exact', 'fixed'),
      match_amount: '10',
      bonus_amount: '1',
    }
    const under50 = {
      ...createEmptyRuleDraft('range', 'percent'),
      max_amount: '50',
      max_exclusive: true,
      bonus_percent: '5',
    }
    const range100To200 = {
      ...createEmptyRuleDraft('range', 'percent'),
      min_amount: '100',
      min_exclusive: false,
      max_amount: '200',
      max_exclusive: false,
      bonus_percent: '1.15',
    }

    const result = validateCampaignDrafts(
      [exact10, under50, range100To200],
      identityT
    )
    expect(result.error).toBeNull()
    expect(result.rules).toHaveLength(3)
    expect(result.rules[0]).toMatchObject({
      match_type: 'exact',
      match_quota: 5000000,
      bonus_type: 'fixed',
      bonus_quota: 500000,
    })
    expect(result.rules[1]).toMatchObject({
      match_type: 'range',
      min_quota: 0,
      max_quota: 25000000,
      max_exclusive: true,
      bonus_type: 'percent',
      bonus_percent: 5,
    })
    expect(result.rules[2]).toMatchObject({
      match_type: 'range',
      min_quota: 50000000,
      max_quota: 100000000,
      bonus_type: 'percent',
      bonus_percent: 1.15,
    })
  })

  it('rejects duplicate exact amounts, overlapping ranges, and >2 decimal percentages', () => {
    const dupA = {
      ...createEmptyRuleDraft('exact', 'fixed'),
      match_amount: '10',
      bonus_amount: '1',
    }
    const dupB = {
      ...createEmptyRuleDraft('exact', 'fixed'),
      match_amount: '10',
      bonus_amount: '2',
    }
    expect(validateCampaignDrafts([dupA, dupB], identityT).error).toBe(
      'Duplicate exact match amount in campaign rules'
    )

    const rangeA = {
      ...createEmptyRuleDraft('range', 'percent'),
      min_amount: '100',
      max_amount: '200',
      bonus_percent: '10',
    }
    const rangeB = {
      ...createEmptyRuleDraft('range', 'percent'),
      min_amount: '200',
      max_amount: '500',
      bonus_percent: '15',
    }
    expect(validateCampaignDrafts([rangeA, rangeB], identityT).error).toBe(
      'Amount range rules cannot overlap'
    )

    const badDecimals = {
      ...createEmptyRuleDraft('range', 'percent'),
      min_amount: '100',
      bonus_percent: '7.125',
    }
    expect(validateCampaignDrafts([badDecimals], identityT).error).toBe(
      'Bonus percentage supports at most 2 decimal places'
    )

    const hugeRangeMin = {
      ...createEmptyRuleDraft('range', 'percent'),
      min_amount: '100000000000',
      bonus_percent: '10',
    }
    expect(validateCampaignDrafts([hugeRangeMin], identityT).error).toBe(
      'Campaign rule amount exceeds the maximum limit'
    )

    const hugeExact = {
      ...createEmptyRuleDraft('exact', 'fixed'),
      match_amount: '100000000000',
      bonus_amount: '1',
    }
    expect(validateCampaignDrafts([hugeExact], identityT).error).toBe(
      'Campaign rule amount exceeds the maximum limit'
    )
  })

  it('computes safe boundary transition delays without 32-bit timeout overflow or tight loops', () => {
    const nowMs = 1_765_000_000_000
    expect(
      getCampaignNextTransitionDelayMs(
        {
          phase: 'upcoming',
          start_time: 1_765_000_002,
          end_time: 1_765_003_600,
        },
        nowMs
      )
    ).toBe(2_250)

    expect(
      getCampaignNextTransitionDelayMs(
        {
          phase: 'active',
          start_time: 1_765_000_000,
          end_time: 1_765_000_000 + 30 * 86_400,
        },
        nowMs
      )
    ).toBe(2_147_483_647)

    expect(
      getCampaignNextTransitionDelayMs(
        {
          phase: 'upcoming',
          start_time: 1_764_999_998,
          end_time: 1_765_003_600,
        },
        nowMs
      )
    ).toBe(5_000)
  })

  it('round-trips rules to drafts and formats summaries clearly', () => {
    const rule = {
      match_type: 'range' as const,
      max_quota: 25000000,
      max_exclusive: true,
      bonus_type: 'percent' as const,
      bonus_percent: 5,
    }
    const draft = ruleToDraft(rule)
    expect(draft.max_amount).toBe('50')
    expect(draft.max_exclusive).toBe(true)
    expect(draft.bonus_percent).toBe('5')

    const summary = formatCampaignRuleSummary(rule, identityT, 'zh-CN')
    expect(summary).toContain('Under')
    expect(summary).toContain('+5% bonus')
  })

  it('computes campaign runtime status accurately', () => {
    expect(
      getCampaignRuntimeStatus(
        {
          status: TOPUP_CAMPAIGN_STATUS.DISABLED,
          start_time: 100,
          end_time: 200,
        },
        150
      )
    ).toBe('disabled')
    expect(
      getCampaignRuntimeStatus(
        {
          status: TOPUP_CAMPAIGN_STATUS.ENABLED,
          start_time: 100,
          end_time: 200,
        },
        50
      )
    ).toBe('upcoming')
    expect(
      getCampaignRuntimeStatus(
        {
          status: TOPUP_CAMPAIGN_STATUS.ENABLED,
          start_time: 100,
          end_time: 200,
        },
        150
      )
    ).toBe('active')
    expect(
      getCampaignRuntimeStatus(
        {
          status: TOPUP_CAMPAIGN_STATUS.ENABLED,
          start_time: 100,
          end_time: 200,
        },
        200
      )
    ).toBe('ended')
  })
})
