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
export const TOPUP_CAMPAIGN_STATUS = {
  ENABLED: 1,
  DISABLED: 2,
} as const

export type TopUpCampaignMatchType = 'exact' | 'range'
export type TopUpCampaignBonusType = 'fixed' | 'percent'

export type TopUpCampaignStatusFilter =
  | ''
  | 'active'
  | 'upcoming'
  | 'ended'
  | 'disabled'
  | 'enabled'

export type TopUpCampaignRuntimeStatus =
  | 'active'
  | 'upcoming'
  | 'ended'
  | 'disabled'

export interface TopUpCampaignRule {
  match_type: TopUpCampaignMatchType
  match_quota?: number
  min_quota?: number
  min_exclusive?: boolean
  max_quota?: number
  max_exclusive?: boolean
  bonus_type: TopUpCampaignBonusType
  bonus_quota?: number
  bonus_percent?: number
}

export type TopUpCampaignPhase = 'active' | 'upcoming'

export interface PublicTopUpCampaign {
  id: number
  name: string
  description: string
  rule_text?: string
  start_time: number
  end_time: number
  banner_start_time?: number
  exclude_referral_rebate: boolean
  phase?: TopUpCampaignPhase
  rules: TopUpCampaignRule[]
}

export interface TopUpCampaign extends PublicTopUpCampaign {
  status: number
  show_banner: boolean
  banner_start_time: number
  total_redemptions: number
  total_base_quota: number
  total_bonus_quota: number
  created_by: number
  created_at: number
  updated_at: number
}

export interface TopUpCampaignRecord {
  id: number
  campaign_id: number
  campaign_name: string
  user_id: number
  username: string
  redemption_id: number
  base_quota: number
  bonus_quota: number
  rule_match: TopUpCampaignMatchType | string
  bonus_type: TopUpCampaignBonusType | string
  bonus_percent: number
  created_at: number
}

export interface TopUpCampaignPayload {
  name: string
  description: string
  rule_text: string
  status: number
  start_time: number
  end_time: number
  show_banner: boolean
  banner_start_time: number
  exclude_referral_rebate: boolean
  rules: TopUpCampaignRule[]
}

export interface TopUpCampaignPage<T> {
  items: T[]
  total: number
  page: number
  page_size: number
}
