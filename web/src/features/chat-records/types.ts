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

export type ChatRecordSource = 'api' | 'playground' | ''

export type ChatRecordProtocolFormat =
  | 'openai_chat'
  | 'openai_responses'
  | 'claude'
  | 'gemini'
  | ''

export type ChatRecordExportFormat = 'jsonl' | 'json' | 'markdown'

export type ChatVaultChallengePurpose = 'setup' | 'unlock' | 'export'

export interface ChatRecordMessage {
  role: string
  content: string
}

export interface ChatRecordDecryptedPayload {
  messages: ChatRecordMessage[]
  response_content: string
  reasoning_content: string
  request_preview: string
  response_preview: string
  message_count: number
  has_reasoning: boolean
}

export interface ChatRecordWireItem {
  id: number
  user_id: number
  username: string
  token_id: number
  token_name: string
  channel_id: number
  model_name: string
  source: string
  format: string
  request_path: string
  request_id: string
  is_stream: boolean
  status_code: number
  prompt_tokens: number
  completion_tokens: number
  encrypted_payload: string
  key_fingerprint: string
  messages?: ChatRecordMessage[]
  response_content?: string
  reasoning_content?: string
  truncated: boolean
  created_at: number
}

export interface ChatRecordDecryptedItem {
  id: number
  user_id: number
  username: string
  token_id: number
  token_name: string
  channel_id: number
  model_name: string
  source: string
  format: string
  request_path: string
  request_id: string
  is_stream: boolean
  status_code: number
  prompt_tokens: number
  completion_tokens: number
  key_fingerprint: string
  messages: ChatRecordMessage[]
  response_content: string
  reasoning_content: string
  request_preview: string
  response_preview: string
  message_count: number
  has_reasoning: boolean
  decryption_error?: string
  truncated: boolean
  created_at: number
}

export interface ChatRecordStats {
  stored_total: number
  enabled_user_count: number
  max_id?: number
  stored_bytes?: number
  disk_total_bytes?: number
  disk_used_bytes?: number
  disk_free_bytes?: number
  disk_used_percent?: number
}

export interface ChatRecordTargetSummary {
  user_id: number
  username: string
  display_name: string
  group: string
  status: number
  role: number
  record_count: number
  updated_at: number
}

export interface ChatVaultStatus {
  configured: boolean
  fingerprint: string
  unlocked: boolean
  unlock_expires_at: number
}

export interface ChatVaultStatusResponse {
  success: boolean
  message: string
  data: ChatVaultStatus
}

export interface ChatVaultExportContext {
  format: ChatRecordExportFormat
  delete_after_export: boolean
  ids?: number[]
  user_id?: number
  username?: string
  model_name?: string
  source?: string
  format_filter?: string
  keyword?: string
  start_timestamp?: number
  end_timestamp?: number
}

export interface ChatVaultChallengeRequest {
  purpose: ChatVaultChallengePurpose
  setup_context?: {
    sign_public_key: string
    encrypt_public_key: string
  }
  export_context?: ChatVaultExportContext
}

export interface ChatVaultChallengeData {
  flow_token: string
  challenge: string
  context_hash: string
  user_id: number
  session_id: string
  expires_at: number
}

export interface ChatVaultChallengeResponse {
  success: boolean
  message: string
  data: ChatVaultChallengeData
}

export interface ChatRecordListParams {
  p?: number
  page_size?: number
  user_id?: number
  username?: string
  model_name?: string
  source?: string
  format?: string
  keyword?: string
  start_timestamp?: number
  end_timestamp?: number
}

export interface ChatRecordListResponse {
  success: boolean
  message: string
  data: {
    items: ChatRecordWireItem[]
    total: number
    page: number
    page_size: number
    stats: ChatRecordStats
  }
}

export interface ChatRecordDetailResponse {
  success: boolean
  message: string
  data: ChatRecordWireItem
}

export interface ChatRecordTargetsResponse {
  success: boolean
  message: string
  data: {
    targets: ChatRecordTargetSummary[]
    stats: ChatRecordStats
  }
}

export interface ExportChatRecordsPayload extends ChatVaultExportContext {
  vault_flow_token: string
  vault_signature: string
}

export interface ExportChatRecordsResponse {
  success: boolean
  message: string
  data: {
    format: ChatRecordExportFormat
    exported_count: number
    deleted_count: number
    items: ChatRecordWireItem[]
  }
}

export interface StartChatRecordsExportResponse {
  success: boolean
  message: string
  data: {
    job_token: string
    format: ChatRecordExportFormat
    delete_after_export: boolean
    total_count: number
    snapshot_max_id: number
  }
}

export interface ChatRecordsExportChunkResponse {
  success: boolean
  message: string
  data: {
    format: ChatRecordExportFormat
    batch_seq?: number
    items: ChatRecordWireItem[]
    has_more: boolean
    exported_count: number
    deleted_count: number
    total_count: number
  }
}

export interface ChatExportBinaryRecordMeta {
  id: number
  user_id: number
  username: string
  token_id: number
  token_name: string
  channel_id: number
  model_name: string
  source: string
  format: string
  request_path: string
  request_id: string
  is_stream: boolean
  status_code: number
  prompt_tokens: number
  completion_tokens: number
  key_fingerprint: string
  truncated: boolean
  created_at: number
  enc_v?: number
  enc_z?: number
  epk_len?: number
  salt_len?: number
  iv_len?: number
  ct_len?: number
  encrypted_payload?: string
  messages?: ChatRecordMessage[]
  response_content?: string
  reasoning_content?: string
}

export interface ChatExportBinaryItem {
  meta: ChatExportBinaryRecordMeta
  epk?: Uint8Array
  salt?: Uint8Array
  iv?: Uint8Array
  ct?: Uint8Array
}

export interface ChatExportDecodedChunk {
  format: ChatRecordExportFormat
  batch_seq: number
  items: ChatExportBinaryItem[]
  has_more: boolean
  exported_count: number
  deleted_count: number
  total_count: number
}

export interface FinishChatRecordsExportResponse {
  success: boolean
  message: string
  data: {
    format?: ChatRecordExportFormat
    exported_count: number
    deleted_count: number
    snapshot_max_id?: number
  }
}

export interface DeleteChatRecordsPayload {
  ids?: number[]
  user_id?: number
  username?: string
  model_name?: string
  source?: string
  format_filter?: string
  keyword?: string
  start_timestamp?: number
  end_timestamp?: number
  max_id?: number
  delete_all?: boolean
  batch_limit?: number
}
