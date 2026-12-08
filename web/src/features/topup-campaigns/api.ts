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

import type {
  PublicTopUpCampaign,
  TopUpCampaign,
  TopUpCampaignPage,
  TopUpCampaignPayload,
  TopUpCampaignRecord,
  TopUpCampaignStatusFilter,
} from './types'

export async function getTopUpCampaignBanner(): Promise<PublicTopUpCampaign | null> {
  const response = await api.get('/api/user/topup/campaign/banner')
  const data = requireServerSuccess(response.data).data
  return data ?? null
}

export async function listTopUpCampaigns(
  page: number,
  pageSize: number,
  keyword = '',
  status: TopUpCampaignStatusFilter = ''
): Promise<TopUpCampaignPage<TopUpCampaign>> {
  const response = await api.get('/api/topup_campaign/', {
    params: {
      p: page,
      page_size: pageSize,
      ...(keyword.trim() ? { keyword: keyword.trim() } : {}),
      ...(status ? { status } : {}),
    },
  })
  return requireServerSuccess(response.data).data
}

export async function getTopUpCampaign(id: number): Promise<TopUpCampaign> {
  const response = await api.get(`/api/topup_campaign/${id}`)
  return requireServerSuccess(response.data).data
}

export async function createTopUpCampaign(
  payload: TopUpCampaignPayload
): Promise<TopUpCampaign> {
  const response = await api.post('/api/topup_campaign/', payload)
  return requireServerSuccess(response.data).data
}

export async function updateTopUpCampaign(
  id: number,
  payload: TopUpCampaignPayload
): Promise<TopUpCampaign> {
  const response = await api.put(`/api/topup_campaign/${id}`, payload)
  return requireServerSuccess(response.data).data
}

export async function updateTopUpCampaignStatus(
  id: number,
  status: number
): Promise<TopUpCampaign> {
  const response = await api.patch(`/api/topup_campaign/${id}/status`, {
    status,
  })
  return requireServerSuccess(response.data).data
}

export async function deleteTopUpCampaign(id: number): Promise<void> {
  const response = await api.delete(`/api/topup_campaign/${id}`)
  requireServerSuccess(response.data)
}

export async function listTopUpCampaignRecords(
  campaignId: number,
  page: number,
  pageSize: number,
  keyword = ''
): Promise<TopUpCampaignPage<TopUpCampaignRecord>> {
  const response = await api.get(`/api/topup_campaign/${campaignId}/records`, {
    params: {
      p: page,
      page_size: pageSize,
      ...(keyword.trim() ? { keyword: keyword.trim() } : {}),
    },
  })
  return requireServerSuccess(response.data).data
}
