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
export interface AdminOperationsPeriodStats {
  active_users: number
  login_users: number
  new_users: number
  top_up_money: number
  top_up_credit_usd: number
  top_up_orders: number
  subscription_money: number
  subscription_orders: number
  redemption_money: number
  admin_adjust_quota: number
  admin_adjust_money: number
  admin_adjust_count: number
  total_revenue_money: number
  paying_users: number
  redemption_quota: number
  redemption_count: number
  consume_quota: number
  request_count: number
  error_count: number
  total_tokens: number
  referral_rebate_quota: number
}

export interface AdminOperationsWindowStats {
  active_users: number
  new_users: number
  total_revenue_money: number
  paying_users: number
  consume_quota: number
  request_count: number
  redemption_quota: number
  redemption_money: number
  admin_adjust_quota: number
  admin_adjust_money: number
}

export interface AdminOperationsPlatformStats {
  total_users: number
  enabled_users: number
  total_paying_users: number
  total_remaining_quota: number
  active_7d_remaining_quota: number
  active_14d_remaining_quota: number
  total_consumed_quota: number
  all_time_revenue_money: number
  all_time_top_up_orders: number
  all_time_redemption_quota: number
  all_time_redemption_money: number
  all_time_admin_adjust_quota: number
  all_time_admin_adjust_money: number
  active_subscriptions: number
  enabled_channels: number
  total_channels: number
  total_referral_rebate_quota: number
}

export interface AdminOperationsDailyPoint {
  date: string
  timestamp: number
  active_users: number
  new_users: number
  top_up_money: number
  subscription_money: number
  redemption_money: number
  redemption_count: number
  admin_adjust_quota: number
  admin_adjust_money: number
  admin_adjust_count: number
  total_revenue_money: number
  order_count: number
  redemption_quota: number
  consume_quota: number
  request_count: number
  error_count: number
  total_tokens: number
}

export interface AdminOperationsTopUser {
  user_id: number
  username: string
  consume_quota: number
  request_count: number
  total_tokens: number
}

export interface AdminOperationsTopModel {
  model_name: string
  consume_quota: number
  request_count: number
  total_tokens: number
  active_users: number
}

export interface AdminOperationsPaymentStat {
  payment_method: string
  source: 'topup' | 'subscription' | 'redemption' | 'admin_adjust' | string
  order_count: number
  total_money: number
  credit_usd: number
}

export interface AdminOperationsRecentTopUp {
  id: number
  user_id: number
  username: string
  source: 'topup' | 'subscription' | 'redemption' | 'admin_adjust' | string
  payment_method: string
  amount: number
  quota?: number
  money: number
  completed_at: number
}

export interface AdminOperationsDashboardData {
  generated_at: number
  days: number
  tz_offset_minutes: number
  today_start: number
  today: AdminOperationsPeriodStats
  yesterday: AdminOperationsPeriodStats
  last_7_days: AdminOperationsWindowStats
  last_30_days: AdminOperationsWindowStats
  platform: AdminOperationsPlatformStats
  daily_trend: AdminOperationsDailyPoint[]
  top_users_today: AdminOperationsTopUser[]
  top_models_today: AdminOperationsTopModel[]
  payment_breakdown: AdminOperationsPaymentStat[]
  recent_top_ups: AdminOperationsRecentTopUp[]
}

export type OperationsRangeDays = 7 | 14 | 30

export type OperationsTrendTab = 'revenue' | 'consumption' | 'users'

export interface AdminOperationsChannelProfitItem {
  id: number
  name: string
  type: number
  status: number
  group: string
  tag?: string | null
  base_url?: string | null
  balance: number
  balance_updated_time: number
  used_quota: number
  today_used_quota: number
  upstream_used?: number | null
  upstream_today_used?: number | null
  upstream_used_updated_time: number
  is_multi_key: boolean
}

export interface AdminOperationsChannelProfitData {
  generated_at: number
  selected_channel_ids?: number[]
  channels: AdminOperationsChannelProfitItem[]
}
