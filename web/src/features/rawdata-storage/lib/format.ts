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
import dayjs from '@/lib/dayjs'
import { formatNumber } from '@/lib/format'

import type { RawDataConfigUpdatePayload, RawDataConfigView } from '../types'

export function formatRawDataBytes(
  bytes: number,
  locale?: Intl.LocalesArgument
): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B'
  const units = ['B', 'KB', 'MB', 'GB', 'TB']
  let value = bytes
  let unitIdx = 0
  while (value >= 1024 && unitIdx < units.length - 1) {
    value /= 1024
    unitIdx++
  }
  return `${formatNumber(value, locale)} ${units[unitIdx]}`
}

export function formatRawDataTimestamp(iso?: string): string {
  if (!iso) return '-'
  const parsed = dayjs(iso)
  if (!parsed.isValid()) return iso
  return parsed.format('YYYY-MM-DD HH:mm:ss')
}

export function buildPreviewS3URI(
  bucket: string,
  prefix: string,
  dateStr: string,
  model: string,
  timeStamp: string
): string {
  const cleanBucket = bucket.trim() || '<bucket>'
  const cleanPrefix = prefix.trim().replaceAll(/^\/+|\/+$/g, '')
  const cleanModel = model.trim() || 'gpt-6-astra'
  const filename = `${cleanModel}-${dateStr}-${timeStamp}.jsonl`
  const key = cleanPrefix
    ? `${cleanPrefix}/${dateStr}/${cleanModel}/${filename}`
    : `${dateStr}/${cleanModel}/${filename}`
  return `s3://${cleanBucket}/${key}`
}

export function configViewToFormState(
  view: RawDataConfigView
): RawDataConfigUpdatePayload {
  return {
    enabled: view.enabled,
    storage_mode: view.storage_mode || 'jsonl',
    dir: view.dir,
    max_files: view.max_files,
    max_per_model: view.max_per_model,
    max_per_session: view.max_per_session,
    max_body_mb: view.max_body_mb,
    include_errors: view.include_errors,
    include_probes: view.include_probes,
    include_non_stream: view.include_non_stream,
    models: [...view.models],
    max_file_size_gb: view.max_file_size_gb || 10,
    timezone: view.timezone || 'Asia/Shanghai',
    delete_local_after_upload: view.delete_local_after_upload,
    s3_enabled: view.s3_enabled,
    s3_dry_run: view.s3_dry_run,
    s3_provider: view.s3_provider || 'Amazon Web Services / Amazon S3',
    s3_bucket: view.s3_bucket,
    s3_region: view.s3_region,
    s3_endpoint: view.s3_endpoint,
    s3_prefix: view.s3_prefix,
    s3_access_key_id: view.s3_access_key_id,
    s3_secret_access_key: '',
    clear_secret_access_key: false,
    s3_session_token: '',
    clear_session_token: false,
  }
}
