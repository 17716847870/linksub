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
  IQCheckConfig,
  IQCheckConfigResponse,
  IQCheckResultsResponse,
  IQCheckRunResponse,
  IQCheckTarget,
} from './types'

type ServerResponse<T> = {
  success: boolean
  message?: string
  data: T
}

export async function getIQCheckResults(params: {
  hours?: number
  channelId?: number | 'all'
  keyword?: string
  includeFailed?: boolean
  page?: number
  pageSize?: number
}): Promise<IQCheckResultsResponse> {
  const query = new URLSearchParams()
  if (params.hours) {
    query.set('hours', String(params.hours))
  }
  if (typeof params.channelId === 'number' && params.channelId > 0) {
    query.set('channel_id', String(params.channelId))
  }
  if (params.keyword?.trim()) {
    query.set('keyword', params.keyword.trim())
  }
  if (params.includeFailed) {
    query.set('include_failed', 'true')
  }
  if (params.page && params.page > 1) {
    query.set('p', String(params.page))
  }
  if (params.pageSize) {
    query.set('page_size', String(params.pageSize))
  }
  const suffix = query.toString() ? `?${query.toString()}` : ''
  const res = await api.get<ServerResponse<IQCheckResultsResponse>>(
    `/api/iq_check/results${suffix}`
  )
  return requireServerSuccess(res.data).data
}

export async function getIQCheckConfig(): Promise<IQCheckConfigResponse> {
  const res = await api.get<ServerResponse<IQCheckConfigResponse>>(
    '/api/iq_check/config'
  )
  return requireServerSuccess(res.data).data
}

export async function updateIQCheckConfig(payload: {
  enabled: boolean
  interval_minutes: number
  prompt: string
  targets: IQCheckTarget[]
}): Promise<IQCheckConfig> {
  const res = await api.put<ServerResponse<IQCheckConfig>>(
    '/api/iq_check/config',
    payload
  )
  return requireServerSuccess(res.data).data
}

export async function triggerIQCheckRun(
  channelIds?: number[]
): Promise<IQCheckRunResponse> {
  const body =
    channelIds && channelIds.length > 0 ? { channel_ids: channelIds } : {}
  const res = await api.post<ServerResponse<IQCheckRunResponse>>(
    '/api/iq_check/run',
    body
  )
  return requireServerSuccess(res.data).data
}

export async function deleteIQCheckResult(id: number): Promise<void> {
  const res = await api.delete<ServerResponse<unknown>>(
    `/api/iq_check/results/${id}`
  )
  requireServerSuccess(res.data)
}
