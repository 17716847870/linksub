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

import type {
  RawDataConfigUpdatePayload,
  RawDataFlushResult,
  RawDataS3TestResult,
  RawDataStatusData,
  RawDataUploadHistoryItem,
} from './types'

export interface RawDataApiResponse<T> {
  success: boolean
  message: string
  data?: T
}

export async function getRawDataStatus(): Promise<
  RawDataApiResponse<RawDataStatusData>
> {
  const response = await api.get<RawDataApiResponse<RawDataStatusData>>(
    '/api/upstream_rawdata/status'
  )
  return response.data
}

export async function updateRawDataConfig(
  payload: RawDataConfigUpdatePayload
): Promise<RawDataApiResponse<RawDataStatusData>> {
  const response = await api.put<RawDataApiResponse<RawDataStatusData>>(
    '/api/upstream_rawdata/config',
    payload
  )
  return response.data
}

export async function testRawDataS3Connection(
  payload: RawDataConfigUpdatePayload
): Promise<RawDataApiResponse<RawDataS3TestResult>> {
  const response = await api.post<RawDataApiResponse<RawDataS3TestResult>>(
    '/api/upstream_rawdata/s3/test',
    payload
  )
  return response.data
}

export async function flushRawDataBuffers(
  dryRun: boolean
): Promise<RawDataApiResponse<RawDataFlushResult>> {
  const response = await api.post<RawDataApiResponse<RawDataFlushResult>>(
    '/api/upstream_rawdata/flush',
    { dry_run: dryRun }
  )
  return response.data
}

export async function retryRawDataUpload(
  id: string,
  dryRun: boolean
): Promise<RawDataApiResponse<RawDataUploadHistoryItem>> {
  const response = await api.post<RawDataApiResponse<RawDataUploadHistoryItem>>(
    `/api/upstream_rawdata/uploads/${encodeURIComponent(id)}/retry`,
    { dry_run: dryRun }
  )
  return response.data
}
