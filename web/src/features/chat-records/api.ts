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
import { createServerError } from '@/lib/server-error-message'

import { decodeChatExportBinaryChunk } from './lib/binary-chunk'
import { triggerBlobDownload } from './lib/blob-download'
import type {
  ChatExportDecodedChunk,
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

export { decodeChatExportBinaryChunk, triggerBlobDownload }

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
  ack_batch_seqs?: number[]
  batch_size?: number
}): Promise<ChatRecordsExportChunkResponse> {
  const res = await api.post('/api/chat_records/export/chunk', payload, {
    skipBusinessError: true,
    skipErrorHandler: true,
  })
  return res.data
}

const exportChunkTextDecoder = new TextDecoder()

export interface ChatExportRawChunkResponse {
  kind: 'binary' | 'json'
  buffer?: ArrayBuffer
  decoded?: ChatExportDecodedChunk
  byteLength: number
  headerBatchSeq?: number
  headerHasMore?: boolean
  headerDeletedCount?: number
  headerTotalCount?: number
  headerItemCount?: number
}

function parseOptionalHeaderInt(value: unknown): number | undefined {
  if (typeof value !== 'string' && typeof value !== 'number') {
    return undefined
  }
  const n = Number(value)
  return Number.isFinite(n) ? n : undefined
}

export async function fetchChatRecordsExportChunkRaw(payload: {
  job_token: string
  ack_delete_last_batch: boolean
  ack_batch_seqs?: number[]
  batch_size?: number
}): Promise<ChatExportRawChunkResponse> {
  let res
  try {
    res = await api.post<ArrayBuffer>(
      '/api/chat_records/export/chunk',
      { ...payload, binary: true },
      {
        headers: { Accept: 'application/octet-stream' },
        responseType: 'arraybuffer',
        skipBusinessError: true,
        skipErrorHandler: true,
      }
    )
  } catch (error) {
    const axiosErr = error as { response?: { data?: unknown } } | undefined
    if (axiosErr?.response?.data instanceof ArrayBuffer) {
      try {
        axiosErr.response.data = JSON.parse(
          exportChunkTextDecoder.decode(axiosErr.response.data)
        )
      } catch {
        // Leave non-JSON binary error payload as-is.
      }
    }
    throw error
  }

  const contentType = String(res.headers?.['content-type'] ?? '').toLowerCase()
  if (
    !(res.data instanceof ArrayBuffer) ||
    contentType.includes('application/json')
  ) {
    const byteLength = res.data instanceof ArrayBuffer ? res.data.byteLength : 0
    const parsed = (
      res.data instanceof ArrayBuffer
        ? JSON.parse(exportChunkTextDecoder.decode(res.data))
        : res.data
    ) as
      | ChatRecordsExportChunkResponse
      | { success: boolean; message?: string; code?: string }
    if (!parsed.success) {
      throw createServerError(parsed, 'Failed to export chat records')
    }
    const jsonRes = parsed as ChatRecordsExportChunkResponse
    return {
      kind: 'json',
      byteLength,
      decoded: {
        format: jsonRes.data.format,
        batch_seq: jsonRes.data.batch_seq ?? 0,
        items: jsonRes.data.items.map((wire) => ({ meta: wire })),
        has_more: jsonRes.data.has_more,
        exported_count: jsonRes.data.exported_count,
        deleted_count: jsonRes.data.deleted_count,
        total_count: jsonRes.data.total_count,
      },
    }
  }

  const hasMoreHeader = res.headers?.['x-chat-export-has-more']
  let headerHasMore: boolean | undefined
  if (hasMoreHeader === '1') {
    headerHasMore = true
  } else if (hasMoreHeader === '0') {
    headerHasMore = false
  }
  return {
    kind: 'binary',
    buffer: res.data,
    byteLength: res.data.byteLength,
    headerBatchSeq: parseOptionalHeaderInt(res.headers?.['x-chat-export-seq']),
    headerHasMore,
    headerDeletedCount: parseOptionalHeaderInt(
      res.headers?.['x-chat-export-deleted']
    ),
    headerTotalCount: parseOptionalHeaderInt(
      res.headers?.['x-chat-export-total']
    ),
    headerItemCount: parseOptionalHeaderInt(
      res.headers?.['x-chat-export-count']
    ),
  }
}

export async function fetchChatRecordsExportChunkBinary(payload: {
  job_token: string
  ack_delete_last_batch: boolean
  ack_batch_seqs?: number[]
  batch_size?: number
}): Promise<ChatExportDecodedChunk> {
  const raw = await fetchChatRecordsExportChunkRaw(payload)
  if (raw.kind === 'json' && raw.decoded) {
    return raw.decoded
  }
  return decodeChatExportBinaryChunk(raw.buffer as ArrayBuffer)
}

export async function finishChatRecordsExport(payload: {
  job_token: string
  ack_delete_last_batch: boolean
  ack_batch_seqs?: number[]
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
  data?: { deleted: number; has_more?: boolean; truncated?: boolean }
}> {
  const res = await api.post('/api/chat_records/delete', payload, {
    skipBusinessError: true,
    skipErrorHandler: true,
  })
  return res.data
}
