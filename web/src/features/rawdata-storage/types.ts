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
export type RawDataStorageMode = 'jsonl' | 'json'

export type RawDataUploadStatus =
  | 'pending'
  | 'uploading'
  | 'uploaded'
  | 'dry_run'
  | 'staged'
  | 'failed'

export interface RawDataConfigView {
  enabled: boolean
  storage_mode: RawDataStorageMode
  dir: string
  max_files: number
  max_per_model: number
  max_per_session: number
  max_body_mb: number
  include_errors: boolean
  include_probes: boolean
  include_non_stream: boolean
  models: string[]
  max_file_size_gb: number
  max_file_size_bytes: number
  timezone: string
  delete_local_after_upload: boolean
  s3_enabled: boolean
  s3_dry_run: boolean
  s3_provider: string
  s3_bucket: string
  s3_region: string
  s3_endpoint: string
  s3_prefix: string
  s3_access_key_id: string
  has_secret_access_key: boolean
  has_session_token: boolean
}

export interface RawDataConfigUpdatePayload {
  enabled: boolean
  storage_mode: RawDataStorageMode
  dir: string
  max_files: number
  max_per_model: number
  max_per_session: number
  max_body_mb: number
  include_errors: boolean
  include_probes: boolean
  include_non_stream: boolean
  models: string[]
  max_file_size_gb: number
  timezone: string
  delete_local_after_upload: boolean
  s3_enabled: boolean
  s3_dry_run: boolean
  s3_provider: string
  s3_bucket: string
  s3_region: string
  s3_endpoint: string
  s3_prefix: string
  s3_access_key_id: string
  s3_secret_access_key: string
  clear_secret_access_key: boolean
  s3_session_token: string
  clear_session_token: boolean
}

export interface RawDataActiveBuffer {
  date: string
  model: string
  filename: string
  local_path: string
  object_key: string
  s3_uri: string
  record_count: number
  size_bytes: number
  max_file_size_bytes: number
  created_at: string
  last_write_at: string
}

export interface RawDataUploadHistoryItem {
  id: string
  date: string
  model: string
  filename: string
  local_path: string
  object_key: string
  s3_uri: string
  record_count: number
  size_bytes: number
  status: RawDataUploadStatus
  trigger: string
  etag?: string
  parts?: number
  duration_ms?: number
  dry_run: boolean
  error?: string
  sealed_at: string
  uploaded_at?: string
  local_exists: boolean
}

export interface RawDataPathPreview {
  model: string
  date: string
  filename: string
  object_key: string
  s3_uri: string
}

export interface RawDataSummary {
  active_buffers: number
  active_bytes: number
  active_records: number
  pending_uploads: number
  uploaded_files: number
  uploaded_bytes: number
  uploaded_records: number
  dry_run_files: number
  failed_uploads: number
  legacy_json_files: number
}

export interface RawDataStatusData {
  config: RawDataConfigView
  summary: RawDataSummary
  active_buffers: RawDataActiveBuffer[]
  upload_history: RawDataUploadHistoryItem[]
  path_previews: RawDataPathPreview[]
}

export interface RawDataS3TestResult {
  reachable: boolean
  read_only_checked: boolean
  status_code: number
  latency_ms: number
  endpoint: string
  bucket: string
  region: string
  sample_s3_uri: string
  message: string
}

export interface RawDataFlushResult {
  sealed_count: number
  dry_run: boolean
  items: RawDataUploadHistoryItem[]
}
