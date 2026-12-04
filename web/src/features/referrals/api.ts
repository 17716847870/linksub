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
import { api } from '@/lib/api'
import { requireServerSuccess } from '@/lib/server-error-message'

export interface ReferralInvitee {
  id: number
  username: string
  email: string
  created_at: number
  rebate_quota: number
}

export interface ReferralOverview {
  rate: number
  compliance_confirmed: boolean
  available_quota: number
  total_quota: number
  invited_count: number
  items: ReferralInvitee[]
}

export async function getReferralOverview(
  page: number,
  pageSize: number
): Promise<ReferralOverview> {
  const response = await api.get('/api/user/referrals', {
    params: { p: page, page_size: pageSize },
  })
  return requireServerSuccess(response.data).data
}

export async function transferReferralRebate(quota: number): Promise<void> {
  const response = await api.post('/api/user/referrals/transfer', { quota })
  requireServerSuccess(response.data)
}

export type AdminReferralSource =
  | ''
  | 'topup'
  | 'redemption'
  | 'admin_adjustment'

export interface AdminReferralSummary {
  rate: number
  compliance_confirmed: boolean
  total_quota: number
  available_quota: number
  transferred_quota: number
  inviter_count: number
  invited_count: number
  rebate_count: number
}

export interface AdminReferralInviter {
  user_id: number
  username: string
  email: string
  invited_count: number
  rebate_count: number
  available_quota: number
  transferred_quota: number
  total_quota: number
}

export interface AdminReferralRecord {
  id: number
  source: string
  top_up_id?: number
  redemption_id?: number
  operator_id?: number
  operator_username?: string
  inviter_id: number
  inviter_username: string
  invitee_id: number
  invitee_username: string
  credited_quota: number
  rate: number
  quota: number
  created_at: number
}

export interface AdminReferralPage<T> {
  items: T[]
  total: number
  page: number
  page_size: number
}

export async function getAdminReferralSummary(): Promise<AdminReferralSummary> {
  const response = await api.get('/api/user/referrals/summary')
  return requireServerSuccess(response.data).data
}

export async function getAdminReferralInviters(
  page: number,
  pageSize: number,
  keyword = ''
): Promise<AdminReferralPage<AdminReferralInviter>> {
  const response = await api.get('/api/user/referrals/inviters', {
    params: {
      p: page,
      page_size: pageSize,
      ...(keyword.trim() ? { keyword: keyword.trim() } : {}),
    },
  })
  return requireServerSuccess(response.data).data
}

export async function getAdminReferralRecords(
  page: number,
  pageSize: number,
  keyword = '',
  source: AdminReferralSource = ''
): Promise<AdminReferralPage<AdminReferralRecord>> {
  const response = await api.get('/api/user/referrals/records', {
    params: {
      p: page,
      page_size: pageSize,
      ...(keyword.trim() ? { keyword: keyword.trim() } : {}),
      ...(source ? { source } : {}),
    },
  })
  return requireServerSuccess(response.data).data
}
