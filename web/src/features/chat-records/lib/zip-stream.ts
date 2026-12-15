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
import { triggerBlobDownload } from './blob-download'
import type { ChatRecordDecryptedItem, ChatRecordExportFormat } from '../types'

const ZIP_U16_MAX = 0xffff
const ZIP_U32_MAX = 0xffffffffn
const UTF8_FLAG = 0x0800

const textEncoder = new TextEncoder()

// Precompute IEEE 802.3 CRC32 lookup table once.
const CRC32_TABLE = (() => {
  const table = new Uint32Array(256)
  for (let i = 0; i < 256; i++) {
    let c = i
    for (let k = 0; k < 8; k++) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    }
    table[i] = c >>> 0
  }
  return table
})()

export function computeCrc32(bytes: Uint8Array): number {
  let crc = 0xffffffff
  const len = bytes.byteLength
  let i = 0
  const unrolledEnd = len - 3
  for (; i < unrolledEnd; i += 4) {
    crc = CRC32_TABLE[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8)
    crc = CRC32_TABLE[(crc ^ bytes[i + 1]) & 0xff] ^ (crc >>> 8)
    crc = CRC32_TABLE[(crc ^ bytes[i + 2]) & 0xff] ^ (crc >>> 8)
    crc = CRC32_TABLE[(crc ^ bytes[i + 3]) & 0xff] ^ (crc >>> 8)
  }
  for (; i < len; i++) {
    crc = CRC32_TABLE[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8)
  }
  return (crc ^ 0xffffffff) >>> 0
}

export async function deflateRaw(
  input: Uint8Array
): Promise<Uint8Array | null> {
  if (typeof CompressionStream === 'undefined' || input.byteLength < 64) {
    return null
  }
  try {
    const cs = new CompressionStream('deflate-raw')
    const source = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(input)
        controller.close()
      },
    })
    const reader = source.pipeThrough(cs).getReader()
    const chunks: Uint8Array[] = []
    let total = 0
    for (;;) {
      const { done, value } = await reader.read()
      if (done) {
        break
      }
      chunks.push(value)
      total += value.byteLength
    }
    if (total >= input.byteLength) {
      return null
    }
    const merged = new Uint8Array(total)
    let offset = 0
    for (const chunk of chunks) {
      merged.set(chunk, offset)
      offset += chunk.byteLength
    }
    return merged
  } catch {
    return null
  }
}

function toDosDateTime(date: Date): { dosTime: number; dosDate: number } {
  const year = Math.max(1980, Math.min(2107, date.getFullYear()))
  const dosTime =
    ((date.getHours() & 0x1f) << 11) |
    ((date.getMinutes() & 0x3f) << 5) |
    ((date.getSeconds() >> 1) & 0x1f)
  const dosDate =
    (((year - 1980) & 0x7f) << 9) |
    (((date.getMonth() + 1) & 0x0f) << 5) |
    (date.getDate() & 0x1f)
  return { dosTime, dosDate }
}

function toSafeArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  if (
    bytes.buffer instanceof ArrayBuffer &&
    bytes.byteOffset === 0 &&
    bytes.byteLength === bytes.buffer.byteLength
  ) {
    return bytes.buffer
  }
  const copy = new Uint8Array(bytes.byteLength)
  copy.set(bytes)
  return copy.buffer
}

export interface PrecompressedZipFileEntry {
  name: string
  payload: Uint8Array
  method: number
  crc: number
  uncompSize: number
}

export interface PrecompressedArchivePart {
  fileName: string
  payload: Uint8Array
  method: number
  crc: number
  uncompSize: number
  recordCount: number
  firstId: number
  lastId: number
}

export interface ZipWritableSink {
  write: (chunk: Uint8Array) => Promise<void>
  close: () => Promise<void>
  abort?: () => Promise<void>
}

interface ZipEntryMeta {
  nameBytes: Uint8Array
  method: number
  crc: number
  compSize: bigint
  uncompSize: bigint
  offset: bigint
  dosTime: number
  dosDate: number
}

/**
 * Standard ZIP / ZIP64 streaming writer.
 * Compresses each part file with browser-native deflate-raw and immediately flushes
 * the local header + compressed bytes to the sink (FileSystemWritableFileStream or Blob parts).
 */
export class StreamingZipWriter {
  private readonly sink: ZipWritableSink
  private readonly entries: ZipEntryMeta[] = []
  private offset = 0n
  private finalized = false

  constructor(sink: ZipWritableSink) {
    this.sink = sink
  }

  get bytesWritten(): number {
    return Number(this.offset)
  }

  get fileCount(): number {
    return this.entries.length
  }

  async addFile(name: string, content: Uint8Array | string): Promise<number> {
    if (this.finalized) {
      throw new Error('ZIP archive is already finalized')
    }
    const rawBytes =
      typeof content === 'string' ? textEncoder.encode(content) : content
    // Overlap native background deflate-raw stream with synchronous JS CRC32 computation.
    const deflatePromise = deflateRaw(rawBytes)
    const crc = computeCrc32(rawBytes)
    const deflated = await deflatePromise
    const payload = deflated ?? rawBytes
    const method = deflated ? 8 : 0

    return this.addPrecompressedFile({
      name,
      payload,
      method,
      crc,
      uncompSize: rawBytes.byteLength,
    })
  }

  async addPrecompressedFile(
    entry: PrecompressedZipFileEntry
  ): Promise<number> {
    if (this.finalized) {
      throw new Error('ZIP archive is already finalized')
    }
    const nameBytes = textEncoder.encode(entry.name)
    const { dosTime, dosDate } = toDosDateTime(new Date())
    const uncompSize = BigInt(entry.uncompSize)
    const compSize = BigInt(entry.payload.byteLength)
    const entryOffset = this.offset

    const needsZip64Size = uncompSize >= ZIP_U32_MAX || compSize >= ZIP_U32_MAX
    const extraField = needsZip64Size ? new Uint8Array(20) : new Uint8Array(0)
    if (needsZip64Size) {
      const ev = new DataView(extraField.buffer)
      ev.setUint16(0, 0x0001, true)
      ev.setUint16(2, 16, true)
      ev.setBigUint64(4, uncompSize, true)
      ev.setBigUint64(12, compSize, true)
    }

    const localHeader = new Uint8Array(
      30 + nameBytes.byteLength + extraField.byteLength
    )
    const lv = new DataView(localHeader.buffer)
    lv.setUint32(0, 0x04034b50, true) // Local file header signature
    lv.setUint16(4, needsZip64Size ? 45 : 20, true) // Version needed
    lv.setUint16(6, UTF8_FLAG, true)
    lv.setUint16(8, entry.method, true)
    lv.setUint16(10, dosTime, true)
    lv.setUint16(12, dosDate, true)
    lv.setUint32(14, entry.crc, true)
    lv.setUint32(18, needsZip64Size ? 0xffffffff : Number(compSize), true)
    lv.setUint32(22, needsZip64Size ? 0xffffffff : Number(uncompSize), true)
    lv.setUint16(26, nameBytes.byteLength, true)
    lv.setUint16(28, extraField.byteLength, true)
    localHeader.set(nameBytes, 30)
    if (extraField.byteLength > 0) {
      localHeader.set(extraField, 30 + nameBytes.byteLength)
    }

    await this.sink.write(localHeader)
    await this.sink.write(entry.payload)
    this.offset += BigInt(localHeader.byteLength + entry.payload.byteLength)

    this.entries.push({
      nameBytes,
      method: entry.method,
      crc: entry.crc,
      compSize,
      uncompSize,
      offset: entryOffset,
      dosTime,
      dosDate,
    })

    return entry.payload.byteLength
  }

  async finalize(): Promise<void> {
    if (this.finalized) {
      return
    }
    this.finalized = true

    const cdStart = this.offset
    let cdSize = 0n

    for (const entry of this.entries) {
      const needUncomp64 = entry.uncompSize >= ZIP_U32_MAX
      const needComp64 = entry.compSize >= ZIP_U32_MAX
      const needOffset64 = entry.offset >= ZIP_U32_MAX
      const zip64Fields: bigint[] = []
      if (needUncomp64) zip64Fields.push(entry.uncompSize)
      if (needComp64) zip64Fields.push(entry.compSize)
      if (needOffset64) zip64Fields.push(entry.offset)

      const extraField =
        zip64Fields.length > 0
          ? new Uint8Array(4 + zip64Fields.length * 8)
          : new Uint8Array(0)
      if (zip64Fields.length > 0) {
        const ev = new DataView(extraField.buffer)
        ev.setUint16(0, 0x0001, true)
        ev.setUint16(2, zip64Fields.length * 8, true)
        for (let i = 0; i < zip64Fields.length; i++) {
          ev.setBigUint64(4 + i * 8, zip64Fields[i], true)
        }
      }

      const cdHeader = new Uint8Array(
        46 + entry.nameBytes.byteLength + extraField.byteLength
      )
      const cv = new DataView(cdHeader.buffer)
      cv.setUint32(0, 0x02014b50, true) // Central directory header signature
      cv.setUint16(4, zip64Fields.length > 0 ? 45 : 20, true) // Version made by
      cv.setUint16(6, zip64Fields.length > 0 ? 45 : 20, true) // Version needed
      cv.setUint16(8, UTF8_FLAG, true)
      cv.setUint16(10, entry.method, true)
      cv.setUint16(12, entry.dosTime, true)
      cv.setUint16(14, entry.dosDate, true)
      cv.setUint32(16, entry.crc, true)
      cv.setUint32(20, needComp64 ? 0xffffffff : Number(entry.compSize), true)
      cv.setUint32(
        24,
        needUncomp64 ? 0xffffffff : Number(entry.uncompSize),
        true
      )
      cv.setUint16(28, entry.nameBytes.byteLength, true)
      cv.setUint16(30, extraField.byteLength, true)
      cv.setUint16(32, 0, true) // File comment length
      cv.setUint16(34, 0, true) // Disk number start
      cv.setUint16(36, 0, true) // Internal attributes
      cv.setUint32(38, 0, true) // External attributes
      cv.setUint32(42, needOffset64 ? 0xffffffff : Number(entry.offset), true)
      cdHeader.set(entry.nameBytes, 46)
      if (extraField.byteLength > 0) {
        cdHeader.set(extraField, 46 + entry.nameBytes.byteLength)
      }

      await this.sink.write(cdHeader)
      cdSize += BigInt(cdHeader.byteLength)
      this.offset += BigInt(cdHeader.byteLength)
    }

    const totalEntries = BigInt(this.entries.length)
    const needsZip64Eocd =
      this.entries.length >= ZIP_U16_MAX ||
      cdSize >= ZIP_U32_MAX ||
      cdStart >= ZIP_U32_MAX

    if (needsZip64Eocd) {
      const zip64EocdOffset = this.offset
      const zip64Eocd = new Uint8Array(56)
      const zv = new DataView(zip64Eocd.buffer)
      zv.setUint32(0, 0x06064b50, true)
      zv.setBigUint64(4, 44n, true)
      zv.setUint16(12, 45, true)
      zv.setUint16(14, 45, true)
      zv.setUint32(16, 0, true)
      zv.setUint32(20, 0, true)
      zv.setBigUint64(24, totalEntries, true)
      zv.setBigUint64(32, totalEntries, true)
      zv.setBigUint64(40, cdSize, true)
      zv.setBigUint64(48, cdStart, true)
      await this.sink.write(zip64Eocd)
      this.offset += 56n

      const locator = new Uint8Array(20)
      const lov = new DataView(locator.buffer)
      lov.setUint32(0, 0x07064b50, true)
      lov.setUint32(4, 0, true)
      lov.setBigUint64(8, zip64EocdOffset, true)
      lov.setUint32(16, 1, true)
      await this.sink.write(locator)
      this.offset += 20n
    }

    const eocd = new Uint8Array(22)
    const ev = new DataView(eocd.buffer)
    ev.setUint32(0, 0x06054b50, true)
    ev.setUint16(4, 0, true)
    ev.setUint16(6, 0, true)
    ev.setUint16(
      8,
      this.entries.length >= ZIP_U16_MAX ? ZIP_U16_MAX : this.entries.length,
      true
    )
    ev.setUint16(
      10,
      this.entries.length >= ZIP_U16_MAX ? ZIP_U16_MAX : this.entries.length,
      true
    )
    ev.setUint32(12, cdSize >= ZIP_U32_MAX ? 0xffffffff : Number(cdSize), true)
    ev.setUint32(
      16,
      cdStart >= ZIP_U32_MAX ? 0xffffffff : Number(cdStart),
      true
    )
    ev.setUint16(20, 0, true)
    await this.sink.write(eocd)
    this.offset += 22n

    await this.sink.close()
  }

  async abort(): Promise<void> {
    if (!this.finalized) {
      this.finalized = true
      await this.sink.abort?.()
    }
  }
}

export function createMemoryBlobZipSink(filename: string): {
  sink: ZipWritableSink
  getBlob: () => Blob
} {
  let parts: BlobPart[] = []
  let finalBlob: Blob | null = null
  return {
    sink: {
      async write(chunk: Uint8Array) {
        parts.push(toSafeArrayBuffer(chunk))
      },
      async close() {
        finalBlob = new Blob(parts, { type: 'application/zip' })
        parts = []
        triggerBlobDownload(finalBlob, filename)
      },
      async abort() {
        parts = []
      },
    },
    getBlob: () => finalBlob ?? new Blob(parts, { type: 'application/zip' }),
  }
}

interface SaveFilePickerWindow extends Window {
  showSaveFilePicker?: (options?: {
    suggestedName?: string
    types?: { description?: string; accept: Record<string, string[]> }[]
  }) => Promise<{
    createWritable: () => Promise<{
      write: (data: BufferSource) => Promise<void>
      close: () => Promise<void>
      abort?: () => Promise<void>
    }>
  }>
}

export function supportsDirectDiskStreamExport(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof (window as SaveFilePickerWindow).showSaveFilePicker === 'function'
  )
}

export async function openDirectDiskZipSink(suggestedName: string): Promise<{
  sink: ZipWritableSink
  filename: string
} | null> {
  const picker = (window as SaveFilePickerWindow).showSaveFilePicker
  if (typeof picker !== 'function') {
    return null
  }
  const handle = await picker({
    suggestedName,
    types: [
      {
        description: 'ZIP Archive',
        accept: { 'application/zip': ['.zip'] },
      },
    ],
  })
  const writable = await handle.createWritable()
  return {
    filename: suggestedName,
    sink: {
      async write(chunk: Uint8Array) {
        await writable.write(toSafeArrayBuffer(chunk))
      },
      async close() {
        await writable.close()
      },
      async abort() {
        await writable.abort?.()
      },
    },
  }
}

function serializeCleanRecord(rec: ChatRecordDecryptedItem) {
  return {
    id: rec.id,
    user_id: rec.user_id,
    username: rec.username,
    token_id: rec.token_id,
    token_name: rec.token_name,
    channel_id: rec.channel_id,
    model_name: rec.model_name,
    source: rec.source,
    format: rec.format,
    request_path: rec.request_path,
    request_id: rec.request_id,
    is_stream: rec.is_stream,
    status_code: rec.status_code,
    prompt_tokens: rec.prompt_tokens,
    completion_tokens: rec.completion_tokens,
    messages: rec.messages,
    response_content: rec.response_content,
    reasoning_content: rec.reasoning_content,
    truncated: rec.truncated,
    created_at: rec.created_at,
  }
}

export function formatRecordsPartText(
  records: ChatRecordDecryptedItem[],
  format: ChatRecordExportFormat,
  partIndex: number
): string {
  if (format === 'json') {
    return `${JSON.stringify(records.map(serializeCleanRecord), null, 2)}\n`
  }
  if (format === 'jsonl') {
    return `${records.map((rec) => JSON.stringify(serializeCleanRecord(rec))).join('\n')}\n`
  }

  const sections: string[] = [
    `# Chat Records Export — Part ${String(partIndex).padStart(4, '0')}`,
    '',
    `- Records in this part: ${records.length}`,
    '',
  ]
  for (const rec of records) {
    sections.push('---', '')
    sections.push(
      `## Record #${rec.id} — ${rec.username || `#${rec.user_id}`} (${rec.model_name || '-'})`
    )
    sections.push('')
    sections.push(
      `- **Time**: ${new Date(rec.created_at * 1000).toISOString()}`
    )
    sections.push(`- **Source**: ${rec.source} (${rec.format})`)
    sections.push(
      `- **Tokens**: ${rec.prompt_tokens} prompt / ${rec.completion_tokens} completion`
    )
    if (rec.token_name) {
      sections.push(`- **Token**: ${rec.token_name}`)
    }
    if (rec.request_id) {
      sections.push(`- **Request ID**: \`${rec.request_id}\``)
    }
    sections.push('')
    sections.push('### Messages')
    sections.push('')
    for (const msg of rec.messages) {
      sections.push(`#### ${msg.role}`)
      sections.push('')
      sections.push(msg.content)
      sections.push('')
    }
    if (rec.reasoning_content.trim() !== '') {
      sections.push('### Reasoning')
      sections.push('')
      sections.push(rec.reasoning_content)
      sections.push('')
    }
    sections.push('### Assistant Response')
    sections.push('')
    sections.push(rec.response_content || '_Empty_')
    sections.push('')
  }
  return sections.join('\n')
}

export function buildArchiveBaseName(): string {
  const now = new Date()
  const stamp = [
    now.getFullYear(),
    String(now.getMonth() + 1).padStart(2, '0'),
    String(now.getDate()).padStart(2, '0'),
    '-',
    String(now.getHours()).padStart(2, '0'),
    String(now.getMinutes()).padStart(2, '0'),
    String(now.getSeconds()).padStart(2, '0'),
  ].join('')
  return `chat-records-${stamp}`
}

export function getPartFileExtension(format: ChatRecordExportFormat): string {
  if (format === 'json') {
    return 'json'
  }
  if (format === 'jsonl') {
    return 'jsonl'
  }
  return 'md'
}

export interface ChatArchivePartSummary {
  file: string
  record_count: number
  first_id: number
  last_id: number
}

const MAX_RECORDS_PER_PART = 5000
const MAX_UNCOMPRESSED_BYTES_PER_PART = 32 * 1024 * 1024 // 32 MB keeps individual part files fast to open
const MEMORY_FALLBACK_VOLUME_LIMIT_BYTES = 256 * 1024 * 1024 // 256 MB compressed per fallback volume

/**
 * Buffers decrypted records into manageable part files (<= 5,000 records and <= 32 MB each),
 * compresses each part into a standard ZIP64 archive, and streams straight to disk when supported
 * or auto-splits volumes in memory fallback so the browser never OOMs even on 500k+ records.
 */
export class ChatRecordArchiveExporter {
  private readonly baseName: string
  private readonly format: ChatRecordExportFormat
  private readonly fingerprint: string
  private readonly directDisk: boolean
  private writer: StreamingZipWriter
  private volumeIndex = 1
  private partIndex = 0
  private pendingRecords: ChatRecordDecryptedItem[] = []
  private pendingApproxBytes = 0
  private readonly volumeParts: ChatArchivePartSummary[] = []
  private totalRecordsWritten = 0
  private totalCompressedBytes = 0

  constructor(options: {
    baseName: string
    format: ChatRecordExportFormat
    fingerprint: string
    sink: ZipWritableSink
    directDisk: boolean
  }) {
    this.baseName = options.baseName
    this.format = options.format
    this.fingerprint = options.fingerprint
    this.directDisk = options.directDisk
    this.writer = new StreamingZipWriter(options.sink)
  }

  get writtenRecords(): number {
    return this.totalRecordsWritten
  }

  get writtenCompressedBytes(): number {
    return this.totalCompressedBytes + this.writer.bytesWritten
  }

  get archiveCount(): number {
    return this.volumeIndex
  }

  async appendPrecompressedPart(part: PrecompressedArchivePart): Promise<void> {
    if (this.pendingRecords.length > 0) {
      await this.flushPart()
    }
    this.partIndex++
    await this.writer.addPrecompressedFile({
      name: part.fileName,
      payload: part.payload,
      method: part.method,
      crc: part.crc,
      uncompSize: part.uncompSize,
    })
    this.totalRecordsWritten += part.recordCount
    this.volumeParts.push({
      file: part.fileName,
      record_count: part.recordCount,
      first_id: part.firstId,
      last_id: part.lastId,
    })
    if (
      !this.directDisk &&
      this.writer.bytesWritten >= MEMORY_FALLBACK_VOLUME_LIMIT_BYTES
    ) {
      await this.closeCurrentVolumeAndRotate()
    }
  }

  async appendRecords(records: ChatRecordDecryptedItem[]): Promise<void> {
    for (const rec of records) {
      const estBytes =
        rec.response_content.length +
        rec.reasoning_content.length +
        rec.messages.reduce((sum, m) => sum + m.content.length + 32, 0) +
        256
      if (
        this.pendingRecords.length > 0 &&
        (this.pendingRecords.length >= MAX_RECORDS_PER_PART ||
          this.pendingApproxBytes + estBytes > MAX_UNCOMPRESSED_BYTES_PER_PART)
      ) {
        await this.flushPart()
      }
      this.pendingRecords.push(rec)
      this.pendingApproxBytes += estBytes
      this.totalRecordsWritten++
    }
  }

  private async flushPart(): Promise<void> {
    if (this.pendingRecords.length === 0) {
      return
    }
    this.partIndex++
    const ext = getPartFileExtension(this.format)
    const fileName = `part-${String(this.partIndex).padStart(4, '0')}.${ext}`
    const text = formatRecordsPartText(
      this.pendingRecords,
      this.format,
      this.partIndex
    )
    const firstId = this.pendingRecords[0].id
    const lastId = this.pendingRecords.at(-1)?.id ?? firstId
    const count = this.pendingRecords.length

    this.pendingRecords = []
    this.pendingApproxBytes = 0

    await this.writer.addFile(fileName, text)
    this.volumeParts.push({
      file: fileName,
      record_count: count,
      first_id: firstId,
      last_id: lastId,
    })

    // In memory-fallback mode (browsers without showSaveFilePicker), rotate volumes
    // before compressed chunks can approach browser Blob memory limits.
    if (
      !this.directDisk &&
      this.writer.bytesWritten >= MEMORY_FALLBACK_VOLUME_LIMIT_BYTES
    ) {
      await this.closeCurrentVolumeAndRotate()
    }
  }

  private async closeCurrentVolumeAndRotate(): Promise<void> {
    await this.writeManifest()
    this.totalCompressedBytes += this.writer.bytesWritten
    await this.writer.finalize()
    this.volumeParts.length = 0
    this.volumeIndex++
    const nextFile = `${this.baseName}-vol${String(this.volumeIndex).padStart(2, '0')}.zip`
    const nextSink = createMemoryBlobZipSink(nextFile)
    this.writer = new StreamingZipWriter(nextSink.sink)
  }

  private async writeManifest(): Promise<void> {
    const manifest = {
      exported_at: new Date().toISOString(),
      format: this.format,
      key_fingerprint: this.fingerprint,
      volume: this.volumeIndex,
      parts: this.volumeParts,
      volume_record_count: this.volumeParts.reduce(
        (sum, p) => sum + p.record_count,
        0
      ),
    }
    await this.writer.addFile(
      'manifest.json',
      `${JSON.stringify(manifest, null, 2)}\n`
    )
  }

  async finish(): Promise<{
    totalRecords: number
    totalParts: number
    archiveCount: number
    compressedBytes: number
  }> {
    await this.flushPart()
    if (this.volumeParts.length > 0) {
      await this.writeManifest()
      this.totalCompressedBytes += this.writer.bytesWritten
      await this.writer.finalize()
    } else {
      await this.writer.abort()
    }
    return {
      totalRecords: this.totalRecordsWritten,
      totalParts: this.partIndex,
      archiveCount: this.volumeIndex,
      compressedBytes: this.totalCompressedBytes,
    }
  }

  async abort(): Promise<void> {
    this.pendingRecords = []
    this.pendingApproxBytes = 0
    await this.writer.abort()
  }
}
