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

import {
  formatNumber,
  formatQuota,
  parseQuotaFromDollars,
  quotaUnitsToEditableAmount,
} from '@/lib/format'

import {
  TOPUP_CAMPAIGN_STATUS,
  type PublicTopUpCampaign,
  type TopUpCampaign,
  type TopUpCampaignBonusType,
  type TopUpCampaignMatchType,
  type TopUpCampaignRule,
  type TopUpCampaignRuntimeStatus,
} from '../types'

const MAX_WALLET_QUOTA = Number.MAX_SAFE_INTEGER
const MAX_TIMEOUT_MS = 2_147_483_647
const MIN_BOUNDARY_REFETCH_DELAY_MS = 5_000
const BOUNDARY_BUFFER_MS = 250

export interface CampaignRuleDraft {
  id: string
  match_type: TopUpCampaignMatchType
  match_amount: string
  min_amount: string
  min_exclusive: boolean
  max_amount: string
  max_exclusive: boolean
  bonus_type: TopUpCampaignBonusType
  bonus_amount: string
  bonus_percent: string
}

let draftCounter = 0

export function createEmptyRuleDraft(
  matchType: TopUpCampaignMatchType = 'exact',
  bonusType: TopUpCampaignBonusType = 'fixed'
): CampaignRuleDraft {
  draftCounter += 1
  return {
    id: `rule-${draftCounter}`,
    match_type: matchType,
    match_amount: '',
    min_amount: '',
    min_exclusive: false,
    max_amount: '',
    max_exclusive: false,
    bonus_type: bonusType,
    bonus_amount: '',
    bonus_percent: '',
  }
}

export function ruleToDraft(rule: TopUpCampaignRule): CampaignRuleDraft {
  draftCounter += 1
  return {
    id: `rule-${draftCounter}`,
    match_type: rule.match_type,
    match_amount:
      rule.match_type === 'exact' && rule.match_quota
        ? String(quotaUnitsToEditableAmount(rule.match_quota))
        : '',
    min_amount:
      rule.match_type === 'range' && rule.min_quota
        ? String(quotaUnitsToEditableAmount(rule.min_quota))
        : '',
    min_exclusive: Boolean(rule.min_exclusive),
    max_amount:
      rule.match_type === 'range' && rule.max_quota
        ? String(quotaUnitsToEditableAmount(rule.max_quota))
        : '',
    max_exclusive: Boolean(rule.max_exclusive),
    bonus_type: rule.bonus_type,
    bonus_amount:
      rule.bonus_type === 'fixed' && rule.bonus_quota
        ? String(quotaUnitsToEditableAmount(rule.bonus_quota))
        : '',
    bonus_percent:
      rule.bonus_type === 'percent' && rule.bonus_percent
        ? String(rule.bonus_percent)
        : '',
  }
}

function parsePositiveNumber(raw: string): number | null {
  const trimmed = raw.trim()
  if (!trimmed) return null
  const value = Number(trimmed)
  if (!Number.isFinite(value) || value <= 0) return null
  return value
}

export function draftToRule(draft: CampaignRuleDraft): TopUpCampaignRule {
  const rule: TopUpCampaignRule = {
    match_type: draft.match_type,
    bonus_type: draft.bonus_type,
  }
  if (draft.match_type === 'exact') {
    const matchVal = parsePositiveNumber(draft.match_amount)
    rule.match_quota = matchVal ? parseQuotaFromDollars(matchVal) : 0
  } else {
    const minVal = parsePositiveNumber(draft.min_amount)
    const maxVal = parsePositiveNumber(draft.max_amount)
    rule.min_quota = minVal ? parseQuotaFromDollars(minVal) : 0
    rule.min_exclusive = Boolean(rule.min_quota && draft.min_exclusive)
    rule.max_quota = maxVal ? parseQuotaFromDollars(maxVal) : 0
    rule.max_exclusive = Boolean(rule.max_quota && draft.max_exclusive)
  }

  if (draft.bonus_type === 'fixed') {
    const bonusVal = parsePositiveNumber(draft.bonus_amount)
    rule.bonus_quota = bonusVal ? parseQuotaFromDollars(bonusVal) : 0
  } else {
    const pctVal = parsePositiveNumber(draft.bonus_percent)
    rule.bonus_percent = pctVal ?? 0
  }
  return rule
}

export function validateCampaignDrafts(
  drafts: CampaignRuleDraft[],
  t: TFunction
): { rules: TopUpCampaignRule[]; error: string | null } {
  if (drafts.length === 0) {
    return {
      rules: [],
      error: t('At least one bonus rule is required'),
    }
  }
  if (drafts.length > 50) {
    return {
      rules: [],
      error: t('Maximum 50 bonus rules are allowed per campaign'),
    }
  }

  const exactSeen = new Set<number>()
  const intervals: Array<{ lo: number; hi: number }> = []
  const rules: TopUpCampaignRule[] = []

  for (const draft of drafts) {
    const rule = draftToRule(draft)

    if (rule.match_type === 'exact') {
      if (!rule.match_quota || rule.match_quota <= 0) {
        return {
          rules: [],
          error: t('Exact match amount must be positive'),
        }
      }
      if (rule.match_quota > MAX_WALLET_QUOTA) {
        return {
          rules: [],
          error: t('Campaign rule amount exceeds the maximum limit'),
        }
      }
      if (exactSeen.has(rule.match_quota)) {
        return {
          rules: [],
          error: t('Duplicate exact match amount in campaign rules'),
        }
      }
      exactSeen.add(rule.match_quota)
    } else {
      const hasMin = Boolean(draft.min_amount.trim())
      const hasMax = Boolean(draft.max_amount.trim())
      if (!hasMin && !hasMax) {
        return {
          rules: [],
          error: t(
            'Amount range must specify at least a minimum or maximum amount'
          ),
        }
      }
      if (hasMin && (!rule.min_quota || rule.min_quota <= 0)) {
        return {
          rules: [],
          error: t('Amount range bounds must be positive'),
        }
      }
      if (hasMax && (!rule.max_quota || rule.max_quota <= 0)) {
        return {
          rules: [],
          error: t('Amount range bounds must be positive'),
        }
      }
      if (
        (rule.min_quota && rule.min_quota > MAX_WALLET_QUOTA) ||
        (rule.max_quota && rule.max_quota > MAX_WALLET_QUOTA)
      ) {
        return {
          rules: [],
          error: t('Campaign rule amount exceeds the maximum limit'),
        }
      }
      if (
        rule.min_quota &&
        rule.max_quota &&
        rule.min_quota >= rule.max_quota
      ) {
        return {
          rules: [],
          error: t('Range minimum must be less than maximum'),
        }
      }
      const lo = rule.min_quota
        ? rule.min_quota + (rule.min_exclusive ? 1 : 0)
        : 1
      const hi = rule.max_quota
        ? rule.max_quota - (rule.max_exclusive ? 1 : 0)
        : MAX_WALLET_QUOTA
      if (lo > hi) {
        return {
          rules: [],
          error: t('Amount range is empty or invalid'),
        }
      }
      intervals.push({ lo, hi })
    }

    if (rule.bonus_type === 'fixed') {
      if (!rule.bonus_quota || rule.bonus_quota <= 0) {
        return {
          rules: [],
          error: t('Fixed bonus amount must be positive'),
        }
      }
      if (rule.bonus_quota > MAX_WALLET_QUOTA) {
        return {
          rules: [],
          error: t('Campaign rule amount exceeds the maximum limit'),
        }
      }
    } else {
      const pct = rule.bonus_percent ?? 0
      if (!Number.isFinite(pct) || pct <= 0 || pct > 1000) {
        return {
          rules: [],
          error: t('Bonus percentage must be greater than 0 and at most 1000'),
        }
      }
      if (!/^\d+(\.\d{1,2})?$/.test(draft.bonus_percent.trim())) {
        return {
          rules: [],
          error: t('Bonus percentage supports at most 2 decimal places'),
        }
      }
    }

    rules.push(rule)
  }

  intervals.sort((a, b) => (a.lo !== b.lo ? a.lo - b.lo : a.hi - b.hi))
  for (let i = 1; i < intervals.length; i += 1) {
    if (intervals[i - 1].hi >= intervals[i].lo) {
      return {
        rules: [],
        error: t('Amount range rules cannot overlap'),
      }
    }
  }

  return { rules, error: null }
}

export function getCampaignNextTransitionDelayMs(
  campaign: Pick<PublicTopUpCampaign, 'phase' | 'start_time' | 'end_time'>,
  nowMs = Date.now()
): number {
  const boundaryMs =
    (campaign.phase === 'upcoming' ? campaign.start_time : campaign.end_time) *
    1000
  if (boundaryMs <= nowMs) {
    return MIN_BOUNDARY_REFETCH_DELAY_MS
  }
  return Math.min(boundaryMs - nowMs + BOUNDARY_BUFFER_MS, MAX_TIMEOUT_MS)
}

export function getCampaignRuntimeStatus(
  campaign: Pick<TopUpCampaign, 'status' | 'start_time' | 'end_time'>,
  nowSeconds = Math.floor(Date.now() / 1000)
): TopUpCampaignRuntimeStatus {
  if (campaign.status !== TOPUP_CAMPAIGN_STATUS.ENABLED) {
    return 'disabled'
  }
  if (nowSeconds < campaign.start_time) {
    return 'upcoming'
  }
  if (nowSeconds >= campaign.end_time) {
    return 'ended'
  }
  return 'active'
}

export function formatCampaignRuleCondition(
  rule: TopUpCampaignRule,
  t: TFunction
): string {
  if (rule.match_type === 'exact') {
    return t('Top up {{amount}}', {
      amount: formatQuota(rule.match_quota ?? 0),
    })
  }
  const hasMin = Boolean(rule.min_quota && rule.min_quota > 0)
  const hasMax = Boolean(rule.max_quota && rule.max_quota > 0)

  if (hasMin && hasMax) {
    const minStr = formatQuota(rule.min_quota ?? 0)
    const maxStr = formatQuota(rule.max_quota ?? 0)
    if (!rule.min_exclusive && !rule.max_exclusive) {
      return `${minStr} – ${maxStr}`
    }
    const minOp = rule.min_exclusive ? '>' : '≥'
    const maxOp = rule.max_exclusive ? '<' : '≤'
    return `${minOp} ${minStr}, ${maxOp} ${maxStr}`
  }
  if (hasMax) {
    const maxStr = formatQuota(rule.max_quota ?? 0)
    if (rule.max_exclusive) {
      return t('Under {{amount}}', { amount: maxStr })
    }
    return t('Up to {{amount}}', { amount: maxStr })
  }
  if (hasMin) {
    const minStr = formatQuota(rule.min_quota ?? 0)
    if (rule.min_exclusive) {
      return t('Over {{amount}}', { amount: minStr })
    }
    return t('{{amount}} and above', { amount: minStr })
  }
  return t('Any amount')
}

export function formatCampaignRuleBonus(
  rule: TopUpCampaignRule,
  t: TFunction,
  locale?: string
): string {
  if (rule.bonus_type === 'percent') {
    return t('+{{percent}}% bonus', {
      percent: formatNumber(rule.bonus_percent ?? 0, locale),
    })
  }
  return t('+{{amount}} bonus', {
    amount: formatQuota(rule.bonus_quota ?? 0),
  })
}

export function formatCampaignRuleSummary(
  rule: TopUpCampaignRule,
  t: TFunction,
  locale?: string
): string {
  return `${formatCampaignRuleCondition(rule, t)} → ${formatCampaignRuleBonus(rule, t, locale)}`
}

export function getCampaignRuleKey(rule: TopUpCampaignRule): string {
  if (rule.match_type === 'exact') {
    return `exact:${rule.match_quota ?? 0}:${rule.bonus_type}:${rule.bonus_quota ?? rule.bonus_percent ?? 0}`
  }
  return `range:${rule.min_quota ?? 0}:${rule.min_exclusive ? 'gt' : 'gte'}:${rule.max_quota ?? 0}:${rule.max_exclusive ? 'lt' : 'lte'}:${rule.bonus_type}:${rule.bonus_quota ?? rule.bonus_percent ?? 0}`
}
