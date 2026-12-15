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
import type { ChatRecordExportFormat } from '../types'
import {
  processExportBinaryBuffer,
  type ProcessedExportChunkResult,
} from './export-chunk-processor'

export type ExportWorkerInboundMessage =
  | {
      type: 'init'
      encryptPrivateKey: CryptoKey
      format: ChatRecordExportFormat
    }
  | {
      type: 'process'
      jobId: number
      buffer: ArrayBuffer
    }

export type ExportWorkerOutboundMessage =
  | {
      type: 'ready'
    }
  | {
      type: 'result'
      jobId: number
      result: ProcessedExportChunkResult
    }
  | {
      type: 'error'
      jobId: number
      message: string
    }

let workerEncryptKey: CryptoKey | null = null
let workerFormat: ChatRecordExportFormat = 'markdown'

const workerScope = self as unknown as {
  addEventListener: (
    type: 'message',
    listener: (event: MessageEvent<ExportWorkerInboundMessage>) => void
  ) => void
  postMessage: (
    message: ExportWorkerOutboundMessage,
    transfer?: Transferable[]
  ) => void
}

workerScope.addEventListener(
  'message',
  (event: MessageEvent<ExportWorkerInboundMessage>) => {
    const msg = event.data
    if (msg.type === 'init') {
      workerEncryptKey = msg.encryptPrivateKey
      workerFormat = msg.format
      workerScope.postMessage({ type: 'ready' })
      return
    }

    if (msg.type === 'process') {
      const key = workerEncryptKey
      if (!key) {
        workerScope.postMessage({
          type: 'error',
          jobId: msg.jobId,
          message: 'Export worker not initialized',
        })
        return
      }
      void processExportBinaryBuffer(key, msg.buffer, workerFormat)
        .then((result) => {
          const transfer: Transferable[] = []
          if (result.part) {
            const buf = result.part.payload.buffer
            if (
              buf instanceof ArrayBuffer &&
              result.part.payload.byteOffset === 0 &&
              result.part.payload.byteLength === buf.byteLength
            ) {
              transfer.push(buf)
            }
          }
          workerScope.postMessage(
            { type: 'result', jobId: msg.jobId, result },
            transfer
          )
        })
        .catch((error: unknown) => {
          workerScope.postMessage({
            type: 'error',
            jobId: msg.jobId,
            message:
              error instanceof Error
                ? error.message
                : 'Chunk processing failed',
          })
        })
    }
  }
)
