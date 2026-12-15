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
import {
  processExportBinaryBuffer,
  processExportDecodedChunk,
  type ProcessedExportChunkResult,
} from './export-chunk-processor'
import type {
  ExportWorkerInboundMessage,
  ExportWorkerOutboundMessage,
} from './export-chunk.worker'

interface QueuedJob {
  jobId: number
  buffer: ArrayBuffer
  resolve: (result: ProcessedExportChunkResult) => void
  reject: (error: Error) => void
}

interface WorkerSlot {
  worker: Worker
  busyJob: QueuedJob | null
}

/**
 * Multi-core Web Worker pool for parallel E2EE decryption, gzip decompression,
 * record formatting, CRC32, and ZIP DEFLATE compression with zero-copy ArrayBuffer
 * transfers. Falls back transparently to inline execution when Workers are unavailable.
 */
export class ChatExportWorkerPool {
  private readonly encryptPrivateKey: CryptoKey
  private readonly format: ChatRecordExportFormat
  private readonly slots: WorkerSlot[] = []
  private readonly queue: QueuedJob[] = []
  private nextJobId = 1
  private disposed = false

  constructor(options: {
    encryptPrivateKey: CryptoKey
    format: ChatRecordExportFormat
    workerCount: number
  }) {
    this.encryptPrivateKey = options.encryptPrivateKey
    this.format = options.format

    if (typeof Worker !== 'undefined' && options.workerCount > 0) {
      for (let i = 0; i < options.workerCount; i++) {
        try {
          const worker = new Worker(
            new URL('./export-chunk.worker.ts', import.meta.url),
            { type: 'module' }
          )
          const slot: WorkerSlot = { worker, busyJob: null }
          worker.addEventListener(
            'message',
            (event: MessageEvent<ExportWorkerOutboundMessage>) => {
              this.handleWorkerMessage(slot, event.data)
            }
          )
          worker.addEventListener('error', (event: ErrorEvent) => {
            this.handleWorkerError(
              slot,
              new Error(event.message || 'Export worker crashed')
            )
          })
          const initMsg: ExportWorkerInboundMessage = {
            type: 'init',
            encryptPrivateKey: options.encryptPrivateKey,
            format: options.format,
          }
          worker.postMessage(initMsg)
          this.slots.push(slot)
        } catch {
          // Stop spawning additional workers if environment blocks module workers
          // or CryptoKey structured clone; remaining work runs cleanly via existing slots or inline.
          break
        }
      }
    }
  }

  get activeWorkerCount(): number {
    return this.slots.length
  }

  processBinaryBuffer(buffer: ArrayBuffer): Promise<ProcessedExportChunkResult> {
    if (this.disposed) {
      return Promise.reject(new Error('Export worker pool disposed'))
    }
    if (this.slots.length === 0) {
      return processExportBinaryBuffer(
        this.encryptPrivateKey,
        buffer,
        this.format
      )
    }

    return new Promise<ProcessedExportChunkResult>((resolve, reject) => {
      const job: QueuedJob = {
        jobId: this.nextJobId++,
        buffer,
        resolve,
        reject,
      }
      this.queue.push(job)
      this.dispatch()
    })
  }

  processDecodedChunk(
    decoded: ChatExportDecodedChunk
  ): Promise<ProcessedExportChunkResult> {
    if (this.disposed) {
      return Promise.reject(new Error('Export worker pool disposed'))
    }
    return processExportDecodedChunk(
      this.encryptPrivateKey,
      decoded,
      this.format
    )
  }

  private dispatch(): void {
    if (this.disposed) {
      return
    }
    for (const slot of this.slots) {
      if (slot.busyJob !== null) {
        continue
      }
      const next = this.queue.shift()
      if (!next) {
        break
      }
      slot.busyJob = next
      const msg: ExportWorkerInboundMessage = {
        type: 'process',
        jobId: next.jobId,
        buffer: next.buffer,
      }
      slot.worker.postMessage(msg, [next.buffer])
    }
  }

  private handleWorkerMessage(
    slot: WorkerSlot,
    msg: ExportWorkerOutboundMessage
  ): void {
    if (msg.type === 'ready') {
      return
    }
    const job = slot.busyJob
    slot.busyJob = null
    if (job && job.jobId === msg.jobId) {
      if (msg.type === 'result') {
        job.resolve(msg.result)
      } else {
        job.reject(new Error(msg.message))
      }
    }
    this.dispatch()
  }

  private handleWorkerError(slot: WorkerSlot, error: Error): void {
    const job = slot.busyJob
    slot.busyJob = null
    if (job) {
      job.reject(error)
    }
    this.dispatch()
  }

  dispose(): void {
    if (this.disposed) {
      return
    }
    this.disposed = true
    const err = new Error('Export cancelled')
    while (this.queue.length > 0) {
      this.queue.shift()?.reject(err)
    }
    for (const slot of this.slots) {
      if (slot.busyJob) {
        slot.busyJob.reject(err)
        slot.busyJob = null
      }
      slot.worker.terminate()
    }
    this.slots.length = 0
  }
}

export function resolveExportWorkerCount(totalRecords: number): number {
  if (typeof Worker === 'undefined' || totalRecords <= 20) {
    return 0
  }
  const cores =
    typeof navigator !== 'undefined' &&
    Number.isFinite(navigator.hardwareConcurrency)
      ? navigator.hardwareConcurrency
      : 4
  return Math.min(8, Math.max(2, cores - 1))
}
