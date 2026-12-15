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
import type {
  ChatExportBinaryItem,
  ChatExportBinaryRecordMeta,
  ChatExportDecodedChunk,
  ChatRecordExportFormat,
} from '../types'

const exportChunkTextDecoder = new TextDecoder()

interface BinaryChunkHeaderPayload {
  format: ChatRecordExportFormat
  batch_seq: number
  has_more: boolean
  exported_count: number
  deleted_count: number
  total_count: number
  items: ChatExportBinaryRecordMeta[]
}

export function decodeChatExportBinaryChunk(
  buffer: ArrayBuffer
): ChatExportDecodedChunk {
  const bytes = new Uint8Array(buffer)
  if (bytes.byteLength < 9) {
    throw new Error('Invalid binary chat export chunk: truncated header')
  }
  if (
    bytes[0] !== 0x4e || // 'N'
    bytes[1] !== 0x43 || // 'C'
    bytes[2] !== 0x52 || // 'R'
    bytes[3] !== 0x42 || // 'B'
    bytes[4] !== 1
  ) {
    throw new Error('Invalid binary chat export chunk header')
  }
  const view = new DataView(buffer)
  const metaLen = view.getUint32(5, false)
  const metaEnd = 9 + metaLen
  if (metaEnd > bytes.byteLength) {
    throw new Error('Invalid binary chat export chunk: metadata out of range')
  }
  const header = JSON.parse(
    exportChunkTextDecoder.decode(bytes.subarray(9, metaEnd))
  ) as BinaryChunkHeaderPayload

  let cursor = metaEnd
  const items: ChatExportBinaryItem[] = header.items.map((meta) => {
    const epkLen = meta.epk_len ?? 0
    const saltLen = meta.salt_len ?? 0
    const ivLen = meta.iv_len ?? 0
    const ctLen = meta.ct_len ?? 0
    if (ctLen <= 0) {
      return { meta }
    }
    const needed = epkLen + saltLen + ivLen + ctLen
    if (cursor + needed > bytes.byteLength) {
      throw new Error('Invalid binary chat export chunk: payload truncated')
    }
    const epk = bytes.subarray(cursor, cursor + epkLen)
    cursor += epkLen
    const salt = bytes.subarray(cursor, cursor + saltLen)
    cursor += saltLen
    const iv = bytes.subarray(cursor, cursor + ivLen)
    cursor += ivLen
    const ct = bytes.subarray(cursor, cursor + ctLen)
    cursor += ctLen
    return { meta, epk, salt, iv, ct }
  })

  return {
    format: header.format,
    batch_seq: header.batch_seq,
    items,
    has_more: header.has_more,
    exported_count: header.exported_count,
    deleted_count: header.deleted_count,
    total_count: header.total_count,
  }
}
