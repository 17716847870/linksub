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
import type { ChatExportDecodedChunk, ChatRecordExportFormat } from '../types'
import { decodeChatExportBinaryChunk } from './binary-chunk'
import { decryptChatRecordBinaryItem } from './vault-crypto'
import {
  computeCrc32,
  deflateRaw,
  formatRecordsPartText,
  getPartFileExtension,
  type PrecompressedArchivePart,
} from './zip-stream'

const textEncoder = new TextEncoder()

export interface ProcessedExportChunkResult {
  batchSeq: number
  hasMore: boolean
  exportedCount: number
  deletedCount: number
  totalCount: number
  part: PrecompressedArchivePart | null
}

async function processDecodedChunkToPart(
  encryptPrivateKey: CryptoKey,
  decoded: ChatExportDecodedChunk,
  format: ChatRecordExportFormat
): Promise<ProcessedExportChunkResult> {
  if (decoded.items.length === 0) {
    return {
      batchSeq: decoded.batch_seq,
      hasMore: decoded.has_more,
      exportedCount: decoded.exported_count,
      deletedCount: decoded.deleted_count,
      totalCount: decoded.total_count,
      part: null,
    }
  }

  const decryptedItems = await Promise.all(
    decoded.items.map((item) =>
      decryptChatRecordBinaryItem(encryptPrivateKey, item)
    )
  )

  const partNumber = Math.max(1, decoded.batch_seq)
  const ext = getPartFileExtension(format)
  const fileName = `part-${String(partNumber).padStart(4, '0')}.${ext}`
  const text = formatRecordsPartText(decryptedItems, format, partNumber)
  const rawBytes = textEncoder.encode(text)

  // Overlap native background deflate-raw stream with synchronous JS CRC32.
  const deflatePromise = deflateRaw(rawBytes)
  const crc = computeCrc32(rawBytes)
  const deflated = await deflatePromise
  const payload = deflated ?? rawBytes
  const method = deflated ? 8 : 0

  return {
    batchSeq: decoded.batch_seq,
    hasMore: decoded.has_more,
    exportedCount: decoded.exported_count,
    deletedCount: decoded.deleted_count,
    totalCount: decoded.total_count,
    part: {
      fileName,
      payload,
      method,
      crc,
      uncompSize: rawBytes.byteLength,
      recordCount: decryptedItems.length,
      firstId: decryptedItems[0].id,
      lastId: decryptedItems.at(-1)?.id ?? decryptedItems[0].id,
    },
  }
}

export async function processExportBinaryBuffer(
  encryptPrivateKey: CryptoKey,
  buffer: ArrayBuffer,
  format: ChatRecordExportFormat
): Promise<ProcessedExportChunkResult> {
  const decoded = decodeChatExportBinaryChunk(buffer)
  return processDecodedChunkToPart(encryptPrivateKey, decoded, format)
}

export async function processExportDecodedChunk(
  encryptPrivateKey: CryptoKey,
  decoded: ChatExportDecodedChunk,
  format: ChatRecordExportFormat
): Promise<ProcessedExportChunkResult> {
  return processDecodedChunkToPart(encryptPrivateKey, decoded, format)
}
