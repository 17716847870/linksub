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
  ChatRecordDetailResponse,
  ChatRecordListParams,
  ChatRecordListResponse,
  ChatRecordTargetsResponse,
  ChatRecordsExportChunkResponse,
  ChatVaultChallengeRequest,
  ChatVaultChallengeResponse,
  ChatVaultStatusResponse,
  DeleteChatRecordsPayload,
  ExportChatRecordsPayload,
  ExportChatRecordsResponse,
  FinishChatRecordsExportResponse,
  StartChatRecordsExportResponse,
} from './types'

export const chatRecordsQueryKeys = {
  all: ['chat-records'] as const,
  vaultStatus: () => [...chatRecordsQueryKeys.all, 'vault-status'] as const,
  list: (params: ChatRecordListParams) =>
    [...chatRecordsQueryKeys.all, 'list', params] as const,
  detail: (id: number) => [...chatRecordsQueryKeys.all, 'detail', id] as const,
  targets: () => [...chatRecordsQueryKeys.all, 'targets'] as const,
}

export async function getChatVaultStatus(): Promise<ChatVaultStatusResponse> {
  const res = await api.get('/api/chat_records/vault/status', {
    disableDuplicate: true,
    skipBusinessError: true,
    skipErrorHandler: true,
  })
  return res.data
}

export async function createChatVaultChallenge(
  payload: ChatVaultChallengeRequest
): Promise<ChatVaultChallengeResponse> {
  const res = await api.post('/api/chat_records/vault/challenge', payload, {
    skipBusinessError: true,
    skipErrorHandler: true,
  })
  return res.data
}

export async function setupChatVault(payload: {
  sign_public_key: string
  encrypt_public_key: string
  flow_token: string
  signature: string
}): Promise<ChatVaultStatusResponse> {
  const res = await api.post('/api/chat_records/vault/setup', payload, {
    skipBusinessError: true,
    skipErrorHandler: true,
  })
  return res.data
}

export async function unlockChatVault(payload: {
  flow_token: string
  signature: string
}): Promise<ChatVaultStatusResponse> {
  const res = await api.post('/api/chat_records/vault/unlock', payload, {
    skipBusinessError: true,
    skipErrorHandler: true,
  })
  return res.data
}

export async function lockChatVault(): Promise<{
  success: boolean
  message: string
  data?: { unlocked: boolean }
}> {
  const res = await api.post(
    '/api/chat_records/vault/lock',
    {},
    {
      skipBusinessError: true,
      skipErrorHandler: true,
    }
  )
  return res.data
}

export async function getChatRecords(
  params: ChatRecordListParams = {}
): Promise<ChatRecordListResponse> {
  const res = await api.get('/api/chat_records/', {
    params,
    skipBusinessError: true,
    skipErrorHandler: true,
  })
  return res.data
}

export async function getChatRecordDetail(
  id: number
): Promise<ChatRecordDetailResponse> {
  const res = await api.get(`/api/chat_records/${id}`, {
    skipBusinessError: true,
    skipErrorHandler: true,
  })
  return res.data
}

export async function getChatRecordTargets(): Promise<ChatRecordTargetsResponse> {
  const res = await api.get('/api/chat_records/targets', {
    skipBusinessError: true,
    skipErrorHandler: true,
  })
  return res.data
}

export async function setChatRecordTarget(
  userId: number,
  enabled: boolean
): Promise<{
  success: boolean
  message: string
  data?: { user_id: number; enabled: boolean }
}> {
  const res = await api.put(
    `/api/chat_records/targets/${userId}`,
    { enabled },
    { skipBusinessError: true, skipErrorHandler: true }
  )
  return res.data
}

export async function exportChatRecords(
  payload: ExportChatRecordsPayload
): Promise<ExportChatRecordsResponse> {
  const res = await api.post('/api/chat_records/export', payload, {
    skipBusinessError: true,
    skipErrorHandler: true,
  })
  return res.data
}

export async function startChatRecordsExport(
  payload: ExportChatRecordsPayload
): Promise<StartChatRecordsExportResponse> {
  const res = await api.post('/api/chat_records/export/start', payload, {
    skipBusinessError: true,
    skipErrorHandler: true,
  })
  return res.data
}

export async function fetchChatRecordsExportChunk(payload: {
  job_token: string
  ack_delete_last_batch: boolean
  batch_size?: number
}): Promise<ChatRecordsExportChunkResponse> {
  const res = await api.post('/api/chat_records/export/chunk', payload, {
    skipBusinessError: true,
    skipErrorHandler: true,
  })
  return res.data
}

export async function finishChatRecordsExport(payload: {
  job_token: string
  ack_delete_last_batch: boolean
}): Promise<FinishChatRecordsExportResponse> {
  const res = await api.post('/api/chat_records/export/finish', payload, {
    skipBusinessError: true,
    skipErrorHandler: true,
  })
  return res.data
}

export async function cancelChatRecordsExport(payload: {
  job_token: string
}): Promise<FinishChatRecordsExportResponse> {
  const res = await api.post('/api/chat_records/export/cancel', payload, {
    skipBusinessError: true,
    skipErrorHandler: true,
  })
  return res.data
}

export async function deleteChatRecords(
  payload: DeleteChatRecordsPayload
): Promise<{
  success: boolean
  message: string
  data?: { deleted: number }
}> {
  const res = await api.post('/api/chat_records/delete', payload, {
    skipBusinessError: true,
    skipErrorHandler: true,
  })
  return res.data
}

export function triggerBlobDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = filename
  document.body.appendChild(link)
  link.click()
  link.remove()
  URL.revokeObjectURL(url)
}
