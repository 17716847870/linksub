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
  AdminOperationsChannelProfitData,
  AdminOperationsDashboardData,
  OperationsRangeDays,
} from './types'

export async function getAdminOperationsDashboard(params: {
  days: OperationsRangeDays
  tzOffsetMinutes: number
  refresh?: boolean
}): Promise<AdminOperationsDashboardData> {
  const res = await api.get<{
    success: boolean
    message?: string
    data?: AdminOperationsDashboardData
  }>('/api/data/admin/operations', {
    params: {
      days: params.days,
      tz_offset: params.tzOffsetMinutes,
      ...(params.refresh ? { refresh: 1 } : {}),
    },
  })

  const payload = requireServerSuccess(res.data)
  if (!payload.data) {
    throw new Error('Missing operations dashboard data')
  }
  return payload.data
}

export async function getAdminOperationsChannelProfit(params: {
  tzOffsetMinutes: number
}): Promise<AdminOperationsChannelProfitData> {
  const res = await api.get<{
    success: boolean
    message?: string
    data?: AdminOperationsChannelProfitData
  }>('/api/data/admin/operations/channel-profit', {
    params: {
      tz_offset: params.tzOffsetMinutes,
    },
  })

  const payload = requireServerSuccess(res.data)
  if (!payload.data) {
    throw new Error('Missing channel profit data')
  }
  return payload.data
}

export async function updateAdminOperationsChannelProfitConfig(
  channelIds: number[]
): Promise<number[]> {
  const res = await api.put<{
    success: boolean
    message?: string
    data?: { selected_channel_ids?: number[] }
  }>('/api/data/admin/operations/channel-profit/config', {
    channel_ids: channelIds,
  })

  const payload = requireServerSuccess(res.data)
  return payload.data?.selected_channel_ids ?? []
}
