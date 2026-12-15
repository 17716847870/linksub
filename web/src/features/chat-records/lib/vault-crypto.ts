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
import type {
  ChatExportBinaryItem,
  ChatRecordDecryptedItem,
  ChatRecordDecryptedPayload,
  ChatRecordExportFormat,
  ChatRecordMessage,
  ChatRecordWireItem,
  ChatVaultChallengePurpose,
} from '../types'

const VAULT_FINGERPRINT_PREFIX = 'new-api-chat-vault-v1:'
const VAULT_E2EE_INFO = 'new-api-chat-record-e2ee-v1'
const VAULT_ALGORITHM = 'P-256-ECDSA+ECDH-HKDF-AES256GCM'

const textEncoder = new TextEncoder()
const textDecoder = new TextDecoder()

export interface LocalChatVaultKeyFile {
  version: 1
  algorithm: typeof VAULT_ALGORITHM
  fingerprint: string
  created_at: string
  sign_public_key_pem: string
  sign_private_key_pem: string
  encrypt_public_key_pem: string
  encrypt_private_key_pem: string
}

export interface LoadedLocalVaultKey {
  fingerprint: string
  signPublicKeyPem: string
  encryptPublicKeyPem: string
  signPrivateKey: CryptoKey
  encryptPrivateKey: CryptoKey
  fileName?: string
}

interface EncryptedEnvelope {
  v: number
  z?: number
  epk: string
  salt: string
  iv: string
  ct: string
}

async function gunzipBytes(compressed: Uint8Array): Promise<Uint8Array> {
  if (typeof DecompressionStream === 'undefined') {
    throw new Error('Browser does not support gzip decompression')
  }
  const ds = new DecompressionStream('gzip')
  const source = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(compressed)
      controller.close()
    },
  })
  const reader = source.pipeThrough(ds).getReader()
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
  const merged = new Uint8Array(total)
  let offset = 0
  for (const chunk of chunks) {
    merged.set(chunk, offset)
    offset += chunk.byteLength
  }
  return merged
}

function getSubtleCrypto(): SubtleCrypto {
  const subtle = globalThis.crypto?.subtle
  if (!subtle) {
    throw new Error(
      'WebCrypto API is unavailable. Please access this page over HTTPS or localhost.'
    )
  }
  return subtle
}

function asBufferSource(bytes: Uint8Array): Uint8Array<ArrayBuffer> {
  if (bytes.buffer instanceof ArrayBuffer) {
    return bytes as Uint8Array<ArrayBuffer>
  }
  const copy = new Uint8Array(bytes.byteLength)
  copy.set(bytes)
  return copy
}

function toArrayBuffer(bytes: Uint8Array): ArrayBuffer {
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

function bytesToHex(bytes: Uint8Array): string {
  let out = ''
  for (const b of bytes) {
    out += b.toString(16).padStart(2, '0')
  }
  return out
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = ''
  const chunkSize = 0x8000
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const chunk = bytes.subarray(i, i + chunkSize)
    binary += String.fromCharCode(...chunk)
  }
  return btoa(binary)
}

function base64ToBytes(input: string): Uint8Array {
  const normalized = input.replaceAll(/\s+/g, '')
  const binary = atob(normalized)
  const out = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i++) {
    out[i] = binary.charCodeAt(i)
  }
  return out
}

export function bytesToBase64Url(bytes: Uint8Array): string {
  return bytesToBase64(bytes)
    .replaceAll('+', '-')
    .replaceAll('/', '_')
    .replace(/=+$/, '')
}

export function base64UrlToBytes(input: string): Uint8Array {
  const cleaned = input.trim().replaceAll('-', '+').replaceAll('_', '/')
  const pad = cleaned.length % 4
  const padded = pad === 0 ? cleaned : cleaned + '='.repeat(4 - pad)
  return base64ToBytes(padded)
}

function derToPem(
  der: ArrayBuffer | Uint8Array,
  label: 'PUBLIC KEY' | 'PRIVATE KEY'
): string {
  const bytes = der instanceof Uint8Array ? der : new Uint8Array(der)
  const b64 = bytesToBase64(bytes)
  const lines: string[] = []
  for (let i = 0; i < b64.length; i += 64) {
    lines.push(b64.slice(i, i + 64))
  }
  return `-----BEGIN ${label}-----\n${lines.join('\n')}\n-----END ${label}-----`
}

function pemToDer(
  pem: string,
  expectedLabel: 'PUBLIC KEY' | 'PRIVATE KEY'
): Uint8Array {
  const trimmed = pem.trim()
  const beginHeader = `-----BEGIN ${expectedLabel}-----`
  const endFooter = `-----END ${expectedLabel}-----`
  if (!trimmed.startsWith(beginHeader) || !trimmed.endsWith(endFooter)) {
    throw new Error(`Invalid ${expectedLabel} PEM format`)
  }
  const body = trimmed.slice(
    beginHeader.length,
    trimmed.length - endFooter.length
  )
  return base64ToBytes(body)
}

function concatBytes(...parts: Uint8Array[]): Uint8Array {
  let total = 0
  for (const part of parts) {
    total += part.byteLength
  }
  const merged = new Uint8Array(total)
  let offset = 0
  for (const part of parts) {
    merged.set(part, offset)
    offset += part.byteLength
  }
  return merged
}

function bytesEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.byteLength !== b.byteLength) {
    return false
  }
  let diff = 0
  for (let i = 0; i < a.byteLength; i++) {
    diff |= a[i] ^ b[i]
  }
  return diff === 0
}

export async function computeVaultFingerprint(
  signSpkiDer: Uint8Array,
  encryptSpkiDer: Uint8Array
): Promise<string> {
  const subtle = getSubtleCrypto()
  const payload = concatBytes(
    textEncoder.encode(VAULT_FINGERPRINT_PREFIX),
    signSpkiDer,
    textEncoder.encode(':'),
    encryptSpkiDer
  )
  const digest = await subtle.digest('SHA-256', toArrayBuffer(payload))
  return bytesToHex(new Uint8Array(digest))
}

export async function generateLocalVaultKeyFile(): Promise<{
  keyFile: LocalChatVaultKeyFile
  fileName: string
}> {
  const subtle = getSubtleCrypto()

  const [signPair, encryptPair] = await Promise.all([
    subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, [
      'sign',
      'verify',
    ]),
    subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, [
      'deriveBits',
    ]),
  ])

  const [signPubDer, signPrivDer, encPubDer, encPrivDer] = await Promise.all([
    subtle.exportKey('spki', signPair.publicKey),
    subtle.exportKey('pkcs8', signPair.privateKey),
    subtle.exportKey('spki', encryptPair.publicKey),
    subtle.exportKey('pkcs8', encryptPair.privateKey),
  ])

  const signPubBytes = new Uint8Array(signPubDer)
  const encPubBytes = new Uint8Array(encPubDer)
  const fingerprint = await computeVaultFingerprint(signPubBytes, encPubBytes)

  const keyFile: LocalChatVaultKeyFile = {
    version: 1,
    algorithm: VAULT_ALGORITHM,
    fingerprint,
    created_at: new Date().toISOString(),
    sign_public_key_pem: derToPem(signPubBytes, 'PUBLIC KEY'),
    sign_private_key_pem: derToPem(signPrivDer, 'PRIVATE KEY'),
    encrypt_public_key_pem: derToPem(encPubBytes, 'PUBLIC KEY'),
    encrypt_private_key_pem: derToPem(encPrivDer, 'PRIVATE KEY'),
  }

  return {
    keyFile,
    fileName: `new-api-chat-vault-key-${fingerprint.slice(0, 12)}.json`,
  }
}

export function downloadLocalVaultKeyFile(
  keyFile: LocalChatVaultKeyFile,
  fileName?: string
): void {
  const blob = new Blob([`${JSON.stringify(keyFile, null, 2)}\n`], {
    type: 'application/json;charset=utf-8',
  })
  triggerBlobDownload(
    blob,
    fileName ||
      `new-api-chat-vault-key-${keyFile.fingerprint.slice(0, 12)}.json`
  )
}

export async function parseLocalVaultKeyFile(
  rawJson: string,
  fileName?: string
): Promise<LoadedLocalVaultKey> {
  const subtle = getSubtleCrypto()

  let parsed: Partial<LocalChatVaultKeyFile>
  try {
    parsed = JSON.parse(rawJson) as Partial<LocalChatVaultKeyFile>
  } catch {
    throw new Error('Invalid local private key file: malformed JSON')
  }

  if (
    parsed.version !== 1 ||
    typeof parsed.sign_public_key_pem !== 'string' ||
    typeof parsed.sign_private_key_pem !== 'string' ||
    typeof parsed.encrypt_public_key_pem !== 'string' ||
    typeof parsed.encrypt_private_key_pem !== 'string'
  ) {
    throw new Error(
      'Invalid local private key file: missing required key fields'
    )
  }

  const signPubDer = pemToDer(parsed.sign_public_key_pem, 'PUBLIC KEY')
  const signPrivDer = pemToDer(parsed.sign_private_key_pem, 'PRIVATE KEY')
  const encPubDer = pemToDer(parsed.encrypt_public_key_pem, 'PUBLIC KEY')
  const encPrivDer = pemToDer(parsed.encrypt_private_key_pem, 'PRIVATE KEY')

  if (bytesEqual(signPubDer, encPubDer)) {
    throw new Error('Invalid local private key file: duplicate key material')
  }

  const fingerprint = await computeVaultFingerprint(signPubDer, encPubDer)
  if (
    parsed.fingerprint &&
    parsed.fingerprint.trim().toLowerCase() !== fingerprint
  ) {
    throw new Error(
      'Invalid local private key file: fingerprint does not match key contents'
    )
  }

  const [signPublicKey, signPrivateKey, encryptPrivateKey] = await Promise.all([
    subtle.importKey(
      'spki',
      toArrayBuffer(signPubDer),
      { name: 'ECDSA', namedCurve: 'P-256' },
      false,
      ['verify']
    ),
    subtle.importKey(
      'pkcs8',
      toArrayBuffer(signPrivDer),
      { name: 'ECDSA', namedCurve: 'P-256' },
      false,
      ['sign']
    ),
    subtle.importKey(
      'pkcs8',
      toArrayBuffer(encPrivDer),
      { name: 'ECDH', namedCurve: 'P-256' },
      false,
      ['deriveBits']
    ),
  ])

  // Validate ECDH public key format and verify sign keypair consistency locally.
  await subtle.importKey(
    'spki',
    toArrayBuffer(encPubDer),
    { name: 'ECDH', namedCurve: 'P-256' },
    false,
    []
  )
  const selfCheckData = textEncoder.encode('new-api-chat-vault-self-check')
  const selfCheckSig = await subtle.sign(
    { name: 'ECDSA', hash: 'SHA-256' },
    signPrivateKey,
    toArrayBuffer(selfCheckData)
  )
  const selfCheckValid = await subtle.verify(
    { name: 'ECDSA', hash: 'SHA-256' },
    signPublicKey,
    selfCheckSig,
    toArrayBuffer(selfCheckData)
  )
  if (!selfCheckValid) {
    throw new Error(
      'Invalid local private key file: signing key pair does not match'
    )
  }

  return {
    fingerprint,
    signPublicKeyPem: parsed.sign_public_key_pem.trim(),
    encryptPublicKeyPem: parsed.encrypt_public_key_pem.trim(),
    signPrivateKey,
    encryptPrivateKey,
    fileName,
  }
}

export async function signVaultChallenge(
  signPrivateKey: CryptoKey,
  params: {
    purpose: ChatVaultChallengePurpose
    userId: number
    sessionId: string
    challenge: string
    contextHash: string
  }
): Promise<string> {
  const subtle = getSubtleCrypto()
  const message = [
    'new-api-chat-vault-v1',
    `purpose=${params.purpose}`,
    `user_id=${params.userId}`,
    `session_id=${params.sessionId}`,
    `challenge=${params.challenge}`,
    `context_hash=${params.contextHash}`,
  ].join('\n')

  const sigBuffer = await subtle.sign(
    { name: 'ECDSA', hash: 'SHA-256' },
    signPrivateKey,
    toArrayBuffer(textEncoder.encode(message))
  )
  return bytesToBase64Url(new Uint8Array(sigBuffer))
}

function summarizePreview(text: string, maxLen = 160): string {
  const collapsed = text.replaceAll(/\s+/g, ' ').trim()
  if (collapsed.length <= maxLen) {
    return collapsed
  }
  return `${collapsed.slice(0, maxLen)}...`
}

function pickRequestPreview(messages: ChatRecordMessage[]): string {
  for (let i = messages.length - 1; i >= 0; i--) {
    const msg = messages[i]
    if (msg.role === 'user' && msg.content.trim() !== '') {
      return summarizePreview(msg.content)
    }
  }
  const last = messages.at(-1)
  return last ? summarizePreview(last.content) : ''
}

const VAULT_E2EE_INFO_BYTES = textEncoder.encode(VAULT_E2EE_INFO)

type ChatRecordDecryptedBase = Omit<
  ChatRecordDecryptedItem,
  | 'messages'
  | 'response_content'
  | 'reasoning_content'
  | 'request_preview'
  | 'response_preview'
  | 'message_count'
  | 'has_reasoning'
  | 'decryption_error'
>

async function decryptRawEnvelopeToRecord(
  encryptPrivateKey: CryptoKey,
  base: ChatRecordDecryptedBase,
  encZ: number | undefined,
  epkBytes: Uint8Array,
  saltBytes: Uint8Array,
  ivBytes: Uint8Array,
  ctBytes: Uint8Array
): Promise<ChatRecordDecryptedItem> {
  const subtle = getSubtleCrypto()
  const ephemeralPub = await subtle.importKey(
    'raw',
    asBufferSource(epkBytes),
    { name: 'ECDH', namedCurve: 'P-256' },
    false,
    []
  )
  const sharedSecret = await subtle.deriveBits(
    { name: 'ECDH', public: ephemeralPub },
    encryptPrivateKey,
    256
  )
  const hkdfKey = await subtle.importKey('raw', sharedSecret, 'HKDF', false, [
    'deriveKey',
  ])
  const aesKey = await subtle.deriveKey(
    {
      name: 'HKDF',
      hash: 'SHA-256',
      salt: asBufferSource(saltBytes),
      info: asBufferSource(VAULT_E2EE_INFO_BYTES),
    },
    hkdfKey,
    { name: 'AES-GCM', length: 256 },
    false,
    ['decrypt']
  )

  const aadText = `v1|uid=${base.user_id}|model=${base.model_name}|req=${base.request_id}|ts=${base.created_at}|fp=${base.key_fingerprint}`
  const plainBuffer = await subtle.decrypt(
    {
      name: 'AES-GCM',
      iv: asBufferSource(ivBytes),
      additionalData: asBufferSource(textEncoder.encode(aadText)),
    },
    aesKey,
    asBufferSource(ctBytes)
  )

  const plainBytes =
    encZ === 1
      ? await gunzipBytes(new Uint8Array(plainBuffer))
      : new Uint8Array(plainBuffer)
  const payload = JSON.parse(
    textDecoder.decode(plainBytes)
  ) as Partial<ChatRecordDecryptedPayload>
  const messages = Array.isArray(payload.messages) ? payload.messages : []
  const responseContent = payload.response_content ?? ''
  const reasoningContent = payload.reasoning_content ?? ''

  return {
    ...base,
    messages,
    response_content: responseContent,
    reasoning_content: reasoningContent,
    request_preview: payload.request_preview ?? pickRequestPreview(messages),
    response_preview:
      payload.response_preview ?? summarizePreview(responseContent),
    message_count: payload.message_count ?? messages.length,
    has_reasoning: payload.has_reasoning ?? reasoningContent.trim() !== '',
  }
}

export async function decryptChatRecordBinaryItem(
  encryptPrivateKey: CryptoKey,
  binaryItem: ChatExportBinaryItem
): Promise<ChatRecordDecryptedItem> {
  const { meta, epk, salt, iv, ct } = binaryItem
  if (epk && salt && iv && ct && meta.enc_v === 1) {
    const base: ChatRecordDecryptedBase = {
      id: meta.id,
      user_id: meta.user_id,
      username: meta.username,
      token_id: meta.token_id,
      token_name: meta.token_name,
      channel_id: meta.channel_id,
      model_name: meta.model_name,
      source: meta.source,
      format: meta.format,
      request_path: meta.request_path,
      request_id: meta.request_id,
      is_stream: meta.is_stream,
      status_code: meta.status_code,
      prompt_tokens: meta.prompt_tokens,
      completion_tokens: meta.completion_tokens,
      key_fingerprint: meta.key_fingerprint,
      truncated: meta.truncated,
      created_at: meta.created_at,
    }
    try {
      return await decryptRawEnvelopeToRecord(
        encryptPrivateKey,
        base,
        meta.enc_z,
        epk,
        salt,
        iv,
        ct
      )
    } catch (error) {
      return {
        ...base,
        messages: [],
        response_content: '',
        reasoning_content: '',
        request_preview: '',
        response_preview: '',
        message_count: 0,
        has_reasoning: false,
        decryption_error:
          error instanceof Error ? error.message : 'Decryption failed',
      }
    }
  }

  return decryptChatRecordWireItem(encryptPrivateKey, {
    ...meta,
    encrypted_payload: meta.encrypted_payload ?? '',
  })
}

export async function decryptChatRecordWireItem(
  encryptPrivateKey: CryptoKey,
  item: ChatRecordWireItem
): Promise<ChatRecordDecryptedItem> {
  const base: ChatRecordDecryptedBase = {
    id: item.id,
    user_id: item.user_id,
    username: item.username,
    token_id: item.token_id,
    token_name: item.token_name,
    channel_id: item.channel_id,
    model_name: item.model_name,
    source: item.source,
    format: item.format,
    request_path: item.request_path,
    request_id: item.request_id,
    is_stream: item.is_stream,
    status_code: item.status_code,
    prompt_tokens: item.prompt_tokens,
    completion_tokens: item.completion_tokens,
    key_fingerprint: item.key_fingerprint,
    truncated: item.truncated,
    created_at: item.created_at,
  }

  // Legacy pre-E2EE plaintext fallback.
  if (!item.encrypted_payload) {
    const messages = item.messages ?? []
    const responseContent = item.response_content ?? ''
    const reasoningContent = item.reasoning_content ?? ''
    return {
      ...base,
      messages,
      response_content: responseContent,
      reasoning_content: reasoningContent,
      request_preview: pickRequestPreview(messages),
      response_preview: summarizePreview(responseContent),
      message_count: messages.length,
      has_reasoning: reasoningContent.trim() !== '',
    }
  }

  try {
    const env = JSON.parse(item.encrypted_payload) as Partial<EncryptedEnvelope>
    if (
      env.v !== 1 ||
      typeof env.epk !== 'string' ||
      typeof env.salt !== 'string' ||
      typeof env.iv !== 'string' ||
      typeof env.ct !== 'string'
    ) {
      throw new Error('Unsupported encrypted payload format')
    }

    return await decryptRawEnvelopeToRecord(
      encryptPrivateKey,
      base,
      env.z,
      base64UrlToBytes(env.epk),
      base64UrlToBytes(env.salt),
      base64UrlToBytes(env.iv),
      base64UrlToBytes(env.ct)
    )
  } catch (error) {
    return {
      ...base,
      messages: [],
      response_content: '',
      reasoning_content: '',
      request_preview: '',
      response_preview: '',
      message_count: 0,
      has_reasoning: false,
      decryption_error:
        error instanceof Error ? error.message : 'Decryption failed',
    }
  }
}

function formatExportTimestamp(unixSeconds: number): string {
  const date = new Date(unixSeconds * 1000)
  return date.toISOString()
}

function buildExportFilename(format: ChatRecordExportFormat): string {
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
  let ext = 'md'
  if (format === 'json') {
    ext = 'json'
  } else if (format === 'jsonl') {
    ext = 'jsonl'
  }
  return `chat-records-${stamp}.${ext}`
}

export function buildExportedChatRecordsBlob(
  records: ChatRecordDecryptedItem[],
  format: ChatRecordExportFormat
): { blob: Blob; filename: string } {
  const filename = buildExportFilename(format)

  if (format === 'json') {
    const clean = records.map((rec) => ({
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
    }))
    return {
      blob: new Blob([`${JSON.stringify(clean, null, 2)}\n`], {
        type: 'application/json;charset=utf-8',
      }),
      filename,
    }
  }

  if (format === 'jsonl') {
    const lines = records.map((rec) =>
      JSON.stringify({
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
      })
    )
    return {
      blob: new Blob([`${lines.join('\n')}\n`], {
        type: 'application/x-ndjson;charset=utf-8',
      }),
      filename,
    }
  }

  // Markdown format
  const sections: string[] = [
    '# Chat Records Export',
    '',
    `- Exported At: ${new Date().toISOString()}`,
    `- Total Records: ${records.length}`,
    '',
  ]

  for (const rec of records) {
    sections.push('---', '')
    sections.push(
      `## Record #${rec.id} — ${rec.username || `#${rec.user_id}`} (${rec.model_name || '-'})`
    )
    sections.push('')
    sections.push(`- **Time**: ${formatExportTimestamp(rec.created_at)}`)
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

  return {
    blob: new Blob([sections.join('\n')], {
      type: 'text/markdown;charset=utf-8',
    }),
    filename,
  }
}

export function formatShortFingerprint(fingerprint: string): string {
  const clean = fingerprint.trim()
  if (clean.length <= 24) {
    return clean
  }
  return `${clean.slice(0, 12)}…${clean.slice(-12)}`
}
