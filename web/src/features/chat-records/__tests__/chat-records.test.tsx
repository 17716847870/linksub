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
import { inflateRawSync } from 'node:zlib'

import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { createInstance } from 'i18next'
import { I18nextProvider } from 'react-i18next'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

import { api } from '@/lib/api'

import { decodeChatExportBinaryChunk } from '../api'
import { ChatRecords } from '../index'
import { processExportBinaryBuffer } from '../lib/export-chunk-processor'
import {
  base64UrlToBytes,
  decryptChatRecordBinaryItem,
  decryptChatRecordWireItem,
  generateLocalVaultKeyFile,
  parseLocalVaultKeyFile,
  signVaultChallenge,
} from '../lib/vault-crypto'
import {
  ChatRecordArchiveExporter,
  computeCrc32,
  type ZipWritableSink,
} from '../lib/zip-stream'
import type { ChatRecordWireItem } from '../types'

// Real test vector encrypted by Go's service.EncryptChatRecordPayload to prove
// byte-for-byte Go <-> Browser WebCrypto wire interoperability.
const GO_VECTOR_KEY_FILE = {
  version: 1 as const,
  algorithm: 'P-256-ECDSA+ECDH-HKDF-AES256GCM' as const,
  fingerprint:
    '4b0d34ab286cb16245dc58896fa0a9a00cb47030241b3546c7ebe2d3c7783624',
  created_at: '2026-12-13T14:00:00.000Z',
  sign_public_key_pem:
    '-----BEGIN PUBLIC KEY-----\nMFkwEwYHKoZIzj0CAQYIKoZIzj0DAQcDQgAEVBvzaXts1g1m/kgRfSXl+M25BoOJ\nCUMEIaVT0koa/+kJ8upOM3rwwIUY6rj3X38kuT32ENUiT9il6ij2rC7uVQ==\n-----END PUBLIC KEY-----\n',
  sign_private_key_pem:
    '-----BEGIN PRIVATE KEY-----\nMIGHAgEAMBMGByqGSM49AgEGCCqGSM49AwEHBG0wawIBAQQgPvjZAtupM2ubE0yV\nvkyxESwbEtZGpoG7wFFmV2koQfahRANCAARUG/Npe2zWDWb+SBF9JeX4zbkGg4kJ\nQwQhpVPSShr/6Qny6k4zevDAhRjquPdffyS5PfYQ1SJP2KXqKPasLu5V\n-----END PRIVATE KEY-----\n',
  encrypt_public_key_pem:
    '-----BEGIN PUBLIC KEY-----\nMFkwEwYHKoZIzj0CAQYIKoZIzj0DAQcDQgAEy3ZU5FdGJIlxY5cLq07W2jfG//Me\nUnkd6e+zbshosmvgfqey40srJfqkZH9DaIr1wyGZhzWx1VE9tr7CfKdCaQ==\n-----END PUBLIC KEY-----\n',
  encrypt_private_key_pem:
    '-----BEGIN PRIVATE KEY-----\nMIGHAgEAMBMGByqGSM49AgEGCCqGSM49AwEHBG0wawIBAQQgLSCxe2ndxbq6Ooxm\nXshW3IgKLXnkV/TxaUUFprpYB5ShRANCAATLdlTkV0YkiXFjlwurTtbaN8b/8x5S\neR3p77NuyGiya+B+p7LjSysl+qRkf0NoivXDIZmHNbHVUT22vsJ8p0Jp\n-----END PRIVATE KEY-----\n',
}

const GO_VECTOR_WIRE_RECORD: ChatRecordWireItem = {
  id: 42,
  user_id: 2,
  username: 'alice',
  token_id: 7,
  token_name: 'alice-token',
  channel_id: 3,
  model_name: 'gpt-6-astra',
  source: 'api',
  format: 'openai_chat',
  request_path: '/v1/chat/completions',
  request_id: 'req-42',
  is_stream: true,
  status_code: 200,
  prompt_tokens: 120,
  completion_tokens: 45,
  encrypted_payload:
    '{"v":1,"epk":"BBYwrwz3gJTIPpG4jhwrflikmf331iEuoGtQyWOsQ_gg61vhr0FE9L7Tdr2qQsGcYyHqw4ZpyLFW2e-bvDkkMl0","salt":"nhgMynzwlOSIcJxdzdHBtdLwSZRk0v2zG3kFkdjCcs0","iv":"bOFcN5WqSBNA7tt-","ct":"F0x3mq7smf6R9tRXUZMlcnywCshlPVxCy7YxNjnrZZMKhoCG-ZfatKWfrUvaCpFJPhbNjb0p_Hfs3vDpGceganFZqTGJFvPQKhlRnx14XTWVPGhFZNXyoT3KA01MU3lhkn9qMvwmGt0BLmKR4pP9_HcaCO1Gd2da3QicltvKHz8FWcFPnWk-9-27ZKsQFo4IsttWtGlTwEit9J6xohVm8_a1QuEV2RtR8US6TnXnSnBT2-EYluKtWXumPtdcM2ekMhag1U_GWYTgx0sMkCWNlfHcxGCAMVchko4eOymxruDlVxoV1y2QhN3h5pBt-L5S3XuVjxIRAC1pR-iQYMaS2odlwYD2c0LiCMtH2JWQ3grX8OKh6bAMnZGp0LDQC83AuxjT7UMNcz3pKWhI_09Kib7-cBdG_Oj2Shb7sgnVRNkpZGYo7kNyjiZi-F94NopSKOMblcGdHwrmvD73cjadrfgT9q0Y5DbyG1332LEKEhfqBSXH3zAGJLia_wA6H4I46-FP6xd_SsbkYtiEJW1M6xfH-zT80NdACpf3An35kqCE30kxkGoreKni"}',
  key_fingerprint: GO_VECTOR_KEY_FILE.fingerprint,
  truncated: false,
  created_at: 1797160000,
}

const i18n = createInstance()
await i18n.init({
  lng: 'en',
  resources: { en: { translation: {} } },
  initAsync: false,
})

function renderChatRecords() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  return render(
    <I18nextProvider i18n={i18n}>
      <QueryClientProvider client={client}>
        <ChatRecords />
      </QueryClientProvider>
    </I18nextProvider>
  )
}

function makeJsonFile(obj: unknown, name: string): File {
  const json = JSON.stringify(obj)
  const file = new File([json], name, { type: 'application/json' })
  if (typeof file.text !== 'function') {
    Object.defineProperty(file, 'text', {
      value: async () => json,
    })
  }
  return file
}

beforeEach(() => {
  vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:mock-chat-export')
  vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {})
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {})
})

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

it('decrypts Go-encrypted E2EE payloads and enforces GCM AAD and keygen/signing format', async () => {
  const loaded = await parseLocalVaultKeyFile(
    JSON.stringify(GO_VECTOR_KEY_FILE),
    'go-key.json'
  )
  expect(loaded.fingerprint).toBe(GO_VECTOR_KEY_FILE.fingerprint)

  const decrypted = await decryptChatRecordWireItem(
    loaded.encryptPrivateKey,
    GO_VECTOR_WIRE_RECORD
  )
  expect(decrypted.decryption_error).toBeUndefined()
  expect(decrypted.messages).toEqual([
    { role: 'system', content: 'You are concise.' },
    { role: 'user', content: 'Explain how caching works' },
  ])
  expect(decrypted.response_content).toBe(
    'Caching stores frequently accessed data in fast memory.'
  )
  expect(decrypted.reasoning_content).toBe('Break down the definition simply.')

  // Also decrypt a real Go-generated gzip-compressed ("z":1) E2EE payload.
  const gzippedWire: ChatRecordWireItem = {
    ...GO_VECTOR_WIRE_RECORD,
    id: 99,
    model_name: 'deepseek-v4.1-flash',
    request_id: 'req-large-gz',
    created_at: 1797179585,
    encrypted_payload:
      '{"v":1,"z":1,"epk":"BGZsF3fo0FRry-tmmCtgCbDjSOe6NoS8pu8B-aGyyEO14yV_meoewlj5Z3gLuE4AOflheX_EfjZYIhzLCsgIvXM","salt":"QizuocLSUDeAL3JckQfDkaP767NozMdqcQck6xskecs","iv":"YKZI4CGeZ-a8hnAR","ct":"o51pEYHmLmH4y8ntl7W_4QaQ5G0_zS02MK-HGeekYGQHjDf8_BTNEgN3M8oexBUTFI3d6ajK-zYi7iSFpH82NPOCiFoTWkfSWYZhiz6UieBW7eoaCbKGf9t7SAmG9OwLimCviM1o87Hzfr__BshymGJvhA7ntH-ggmml2IyadqJ3G_pbIKrTJbrbMjPtXt0GHQJjVFf5QknPGZpec_NBAeata6nsslcWk1f1NSheuNZRrojZU0E0K4N8jLDguevpRF3GtnojF72lxVBQizBVe64Ed6LrF_Te-vguknYPxj_yFk2mKBT0nsJeTPtxmmWp5yI4PQ"}',
  }
  const decryptedGz = await decryptChatRecordWireItem(
    loaded.encryptPrivateKey,
    gzippedWire
  )
  expect(decryptedGz.decryption_error).toBeUndefined()
  expect(decryptedGz.messages).toHaveLength(1)
  expect(decryptedGz.messages[0]?.content).toBe(
    'func readSkill() string { return "ok" }\n'.repeat(80)
  )
  expect(decryptedGz.response_content).toBe(
    'Full uncompressed response preserved.'
  )
  expect(decryptedGz.reasoning_content).toBe('Analyzed full large context.')

  // Tampering bound metadata (user_id) must fail AES-256-GCM AAD verification.
  const tampered = await decryptChatRecordWireItem(loaded.encryptPrivateKey, {
    ...GO_VECTOR_WIRE_RECORD,
    user_id: 999,
  })
  expect(tampered.decryption_error).toBeTruthy()
  expect(tampered.response_content).toBe('')

  // Freshly generated keypair parses cleanly and produces 64-byte IEEE P1363 ECDSA signatures.
  const generated = await generateLocalVaultKeyFile()
  const parsed = await parseLocalVaultKeyFile(
    JSON.stringify(generated.keyFile),
    generated.fileName
  )
  expect(parsed.fingerprint).toBe(generated.keyFile.fingerprint)

  const sig = await signVaultChallenge(parsed.signPrivateKey, {
    purpose: 'unlock',
    userId: 1,
    sessionId: 'sid-1',
    challenge: 'nonce-1',
    contextHash: 'e3b0c44298fc1c149afbf4c8996fb924',
  })
  expect(base64UrlToBytes(sig).byteLength).toBe(64)
})

it('writes standard DEFLATE-compressed ZIP archives with valid headers, CRC32, and manifest', async () => {
  const chunks: Uint8Array[] = []
  const sink: ZipWritableSink = {
    async write(chunk) {
      chunks.push(new Uint8Array(chunk))
    },
    async close() {},
  }

  const loaded = await parseLocalVaultKeyFile(
    JSON.stringify(GO_VECTOR_KEY_FILE),
    'go-key.json'
  )
  const decrypted = await decryptChatRecordWireItem(
    loaded.encryptPrivateKey,
    GO_VECTOR_WIRE_RECORD
  )

  const exporter = new ChatRecordArchiveExporter({
    baseName: 'chat-records-test',
    format: 'jsonl',
    fingerprint: GO_VECTOR_KEY_FILE.fingerprint,
    sink,
    directDisk: true,
  })
  await exporter.appendRecords([decrypted])
  const stats = await exporter.finish()

  expect(stats.totalRecords).toBe(1)
  expect(stats.totalParts).toBe(1)

  const totalLen = chunks.reduce((sum, c) => sum + c.byteLength, 0)
  const zipBytes = new Uint8Array(totalLen)
  let offset = 0
  for (const chunk of chunks) {
    zipBytes.set(chunk, offset)
    offset += chunk.byteLength
  }

  const view = new DataView(zipBytes.buffer)
  expect(view.getUint32(totalLen - 22, true)).toBe(0x06054b50)
  expect(view.getUint16(totalLen - 12, true)).toBe(2)

  const decoder = new TextDecoder()
  const files = new Map<string, string>()
  let pos = 0
  while (pos < totalLen && view.getUint32(pos, true) === 0x04034b50) {
    const method = view.getUint16(pos + 8, true)
    const expectedCrc = view.getUint32(pos + 14, true)
    const compSize = view.getUint32(pos + 18, true)
    const nameLen = view.getUint16(pos + 26, true)
    const extraLen = view.getUint16(pos + 28, true)
    const name = decoder.decode(zipBytes.subarray(pos + 30, pos + 30 + nameLen))
    const dataStart = pos + 30 + nameLen + extraLen
    const rawPayload = zipBytes.subarray(dataStart, dataStart + compSize)
    const plainBytes =
      method === 8 ? new Uint8Array(inflateRawSync(rawPayload)) : rawPayload
    expect(computeCrc32(plainBytes)).toBe(expectedCrc)
    files.set(name, decoder.decode(plainBytes))
    pos = dataStart + compSize
  }

  expect(files.has('part-0001.jsonl')).toBe(true)
  expect(files.has('manifest.json')).toBe(true)
  expect(files.get('part-0001.jsonl')).toContain(
    'Caching stores frequently accessed data in fast memory.'
  )
  expect(files.get('manifest.json')).toContain(GO_VECTOR_KEY_FILE.fingerprint)
})

function packBinaryExportChunk(
  items: ChatRecordWireItem[],
  opts: {
    batchSeq: number
    hasMore: boolean
    exportedCount: number
    deletedCount: number
    totalCount: number
  }
): ArrayBuffer {
  const rawParts: Uint8Array[] = []
  let rawTotal = 0
  const metaItems = items.map((item) => {
    const env = JSON.parse(item.encrypted_payload) as {
      v: number
      z?: number
      epk: string
      salt: string
      iv: string
      ct: string
    }
    const epk = base64UrlToBytes(env.epk)
    const salt = base64UrlToBytes(env.salt)
    const iv = base64UrlToBytes(env.iv)
    const ct = base64UrlToBytes(env.ct)
    rawParts.push(epk, salt, iv, ct)
    rawTotal += epk.byteLength + salt.byteLength + iv.byteLength + ct.byteLength
    const { encrypted_payload: _ignored, ...rest } = item
    return {
      ...rest,
      enc_v: env.v,
      enc_z: env.z,
      epk_len: epk.byteLength,
      salt_len: salt.byteLength,
      iv_len: iv.byteLength,
      ct_len: ct.byteLength,
    }
  })

  const metaBytes = new TextEncoder().encode(
    JSON.stringify({
      format: 'markdown',
      batch_seq: opts.batchSeq,
      has_more: opts.hasMore,
      exported_count: opts.exportedCount,
      deleted_count: opts.deletedCount,
      total_count: opts.totalCount,
      items: metaItems,
    })
  )

  const frame = new Uint8Array(9 + metaBytes.byteLength + rawTotal)
  frame.set([0x4e, 0x43, 0x52, 0x42, 1], 0)
  new DataView(frame.buffer).setUint32(5, metaBytes.byteLength, false)
  frame.set(metaBytes, 9)
  let offset = 9 + metaBytes.byteLength
  for (const part of rawParts) {
    frame.set(part, offset)
    offset += part.byteLength
  }
  return frame.buffer
}

it('decodes NCRB v1 binary export frames and decrypts raw ciphertext without base64 overhead', async () => {
  const key = await parseLocalVaultKeyFile(
    JSON.stringify(GO_VECTOR_KEY_FILE),
    'vault-key.json'
  )
  const frame = packBinaryExportChunk([GO_VECTOR_WIRE_RECORD], {
    batchSeq: 1,
    hasMore: false,
    exportedCount: 1,
    deletedCount: 0,
    totalCount: 1,
  })

  const decoded = decodeChatExportBinaryChunk(frame)
  expect(decoded.batch_seq).toBe(1)
  expect(decoded.has_more).toBe(false)
  expect(decoded.items).toHaveLength(1)
  expect(decoded.items[0].ct?.byteLength).toBeGreaterThan(0)

  const decrypted = await decryptChatRecordBinaryItem(
    key.encryptPrivateKey,
    decoded.items[0]
  )
  expect(decrypted.decryption_error).toBeUndefined()
  expect(decrypted.messages[1]?.content).toBe('Explain how caching works')
  expect(decrypted.response_content).toContain(
    'Caching stores frequently accessed data in fast memory.'
  )

  // Verify the worker chunk processor produces a valid pre-compressed ZIP part directly.
  const processed = await processExportBinaryBuffer(
    key.encryptPrivateKey,
    frame,
    'jsonl'
  )
  expect(processed.batchSeq).toBe(1)
  expect(processed.part).not.toBeNull()
  if (!processed.part) {
    throw new Error('Expected precompressed part')
  }
  const chunks: Uint8Array[] = []
  const sink: ZipWritableSink = {
    async write(chunk) {
      chunks.push(new Uint8Array(chunk))
    },
    async close() {},
  }
  const exporter = new ChatRecordArchiveExporter({
    baseName: 'worker-test',
    format: 'jsonl',
    fingerprint: GO_VECTOR_KEY_FILE.fingerprint,
    sink,
    directDisk: true,
  })
  await exporter.appendPrecompressedPart(processed.part)
  const stats = await exporter.finish()
  expect(stats.totalRecords).toBe(1)
  expect(stats.totalParts).toBe(1)
})

it('locks page behind local private key, decrypts in browser, requires fresh private key for export, and locks cleanly', async () => {
  let unlocked = false
  let records: ChatRecordWireItem[] = [GO_VECTOR_WIRE_RECORD]
  const wrongKey = await generateLocalVaultKeyFile()

  vi.spyOn(api, 'get').mockImplementation(async (url) => {
    if (url === '/api/chat_records/vault/status') {
      return {
        data: {
          success: true,
          message: '',
          data: {
            configured: true,
            fingerprint: GO_VECTOR_KEY_FILE.fingerprint,
            unlocked,
            unlock_expires_at: unlocked ? 1797170000 : 0,
          },
        },
      }
    }
    if (!unlocked) {
      throw new Error(`Locked endpoint ${url} must not be called while locked`)
    }
    if (url === '/api/chat_records/') {
      return {
        data: {
          success: true,
          message: '',
          data: {
            items: records,
            total: records.length,
            page: 1,
            page_size: 20,
            stats: {
              stored_total: records.length,
              enabled_user_count: 1,
              max_id: records[0]?.id ?? 0,
              stored_bytes: 2_684_354_560,
              disk_total_bytes: 107_374_182_400,
              disk_used_bytes: 42_949_672_960,
              disk_free_bytes: 64_424_509_440,
              disk_used_percent: 40,
            },
          },
        },
      }
    }
    if (url === '/api/chat_records/targets') {
      return {
        data: {
          success: true,
          message: '',
          data: {
            targets: [
              {
                user_id: 2,
                username: 'alice',
                display_name: 'Alice',
                group: 'default',
                status: 1,
                role: 1,
                record_count: records.length,
                updated_at: 1797160000,
              },
            ],
            stats: {
              stored_total: records.length,
              enabled_user_count: 1,
              stored_bytes: 2_684_354_560,
              disk_total_bytes: 107_374_182_400,
              disk_used_bytes: 42_949_672_960,
              disk_free_bytes: 64_424_509_440,
              disk_used_percent: 40,
            },
          },
        },
      }
    }
    if (url === '/api/chat_records/42') {
      return {
        data: {
          success: true,
          message: '',
          data: GO_VECTOR_WIRE_RECORD,
        },
      }
    }
    throw new Error(`Unexpected GET ${url}`)
  })

  const postSpy = vi
    .spyOn(api, 'post')
    .mockImplementation(async (url, body) => {
      if (url === '/api/chat_records/vault/challenge') {
        const payload = body as { purpose: string }
        return {
          data: {
            success: true,
            message: '',
            data: {
              flow_token: `flow-${payload.purpose}-1`,
              challenge: `chal-${payload.purpose}-1`,
              context_hash: 'ctx-hash-1',
              user_id: 1,
              session_id: 'sid-admin',
              expires_at: 1797160600,
            },
          },
        }
      }
      if (url === '/api/chat_records/vault/unlock') {
        unlocked = true
        return {
          data: {
            success: true,
            message: '',
            data: {
              configured: true,
              fingerprint: GO_VECTOR_KEY_FILE.fingerprint,
              unlocked: true,
              unlock_expires_at: 1797170000,
            },
          },
        }
      }
      if (url === '/api/chat_records/vault/lock') {
        unlocked = false
        return {
          data: {
            success: true,
            message: '',
            data: { unlocked: false },
          },
        }
      }
      if (url === '/api/chat_records/export/start') {
        return {
          data: {
            success: true,
            message: '',
            data: {
              job_token: 'job-export-1',
              format: 'markdown',
              delete_after_export: true,
              total_count: records.length,
              snapshot_max_id: 42,
            },
          },
        }
      }
      if (url === '/api/chat_records/export/chunk') {
        const exported = [...records]
        return {
          headers: { 'content-type': 'application/octet-stream' },
          data: packBinaryExportChunk(exported, {
            batchSeq: 1,
            hasMore: false,
            exportedCount: exported.length,
            deletedCount: 0,
            totalCount: exported.length,
          }),
        }
      }
      if (url === '/api/chat_records/delete') {
        const count = records.length
        records = []
        return {
          data: {
            success: true,
            message: '',
            data: {
              deleted: count,
              has_more: false,
              truncated: false,
            },
          },
        }
      }
      if (url === '/api/chat_records/export/finish') {
        const count = records.length
        records = []
        return {
          data: {
            success: true,
            message: '',
            data: {
              format: 'markdown',
              exported_count: count,
              deleted_count: count,
              snapshot_max_id: 42,
            },
          },
        }
      }
      throw new Error(`Unexpected POST ${url}`)
    })

  renderChatRecords()

  // 1. Vault starts locked; records are never displayed.
  expect(await screen.findByText('Chat Records Vault Locked')).toBeVisible()
  expect(screen.queryByText('Explain how caching works')).toBeNull()

  // 2. Wrong local private key is rejected locally before hitting server.
  const gateInput = screen.getByLabelText(
    'Select Local Private Key File'
  ) as HTMLInputElement
  await userEvent.upload(
    gateInput,
    makeJsonFile(wrongKey.keyFile, 'wrong-key.json')
  )
  expect(
    await screen.findByText(
      'This private key file does not match the fingerprint configured on this server.'
    )
  ).toBeVisible()
  expect(postSpy).not.toHaveBeenCalled()

  // 3. Valid local private key unlocks the vault and decrypts Go-encrypted records locally.
  await userEvent.upload(
    gateInput,
    makeJsonFile(GO_VECTOR_KEY_FILE, 'vault-key.json')
  )
  const previewBtn = await screen.findByText('Explain how caching works')
  expect(previewBtn).toBeVisible()
  expect(await screen.findByText('2.50 GB')).toBeVisible()
  expect(screen.getByText('60.00 GB')).toBeVisible()

  await userEvent.click(previewBtn)
  expect(await screen.findByText('Conversation Detail #42')).toBeVisible()
  expect(await screen.findByText('You are concise.')).toBeVisible()

  // 4. Export dialog MUST require re-selecting the local private key before Export button enables.
  const exportButtons = screen.getAllByRole('button', {
    name: 'Export & Delete',
  })
  await userEvent.click(exportButtons.at(-1) as HTMLElement)

  const confirmExportBtn = await screen.findByRole('button', {
    name: 'Export ZIP & Delete',
  })
  expect(confirmExportBtn).toBeDisabled()

  const exportKeyInput = screen.getByLabelText(
    'Verify Local Private Key for Export'
  ) as HTMLInputElement
  await userEvent.upload(
    exportKeyInput,
    makeJsonFile(GO_VECTOR_KEY_FILE, 'vault-key.json')
  )

  await waitFor(() => expect(confirmExportBtn).toBeEnabled())
  await userEvent.click(confirmExportBtn)

  await waitFor(() =>
    expect(postSpy).toHaveBeenCalledWith(
      '/api/chat_records/export/start',
      expect.objectContaining({
        format: 'markdown',
        delete_after_export: true,
        ids: [42],
        vault_flow_token: 'flow-export-1',
        vault_signature: expect.any(String),
      }),
      expect.anything()
    )
  )
  await waitFor(() =>
    expect(postSpy).toHaveBeenCalledWith(
      '/api/chat_records/export/finish',
      expect.objectContaining({
        job_token: 'job-export-1',
        ack_delete_last_batch: true,
        ack_batch_seqs: [1],
      }),
      expect.anything()
    )
  )

  expect(await screen.findByText('No Chat Records')).toBeVisible()

  // 5. Clicking Lock Vault locks the server session and immediately clears local key state.
  await userEvent.click(screen.getByRole('button', { name: 'Lock Vault' }))
  expect(await screen.findByText('Chat Records Vault Locked')).toBeVisible()
})

it('requires secondary confirmation with snapshot max_id for direct Clear All', async () => {
  let records: ChatRecordWireItem[] = [GO_VECTOR_WIRE_RECORD]
  let unlocked = true

  vi.spyOn(api, 'get').mockImplementation(async (url) => {
    if (url === '/api/chat_records/vault/status') {
      return {
        data: {
          success: true,
          message: '',
          data: {
            configured: true,
            fingerprint: GO_VECTOR_KEY_FILE.fingerprint,
            unlocked,
            unlock_expires_at: 1797200000,
          },
        },
      }
    }
    if (url === '/api/chat_records/') {
      return {
        data: {
          success: true,
          message: '',
          data: {
            items: records,
            total: records.length,
            page: 1,
            page_size: 20,
            stats: {
              stored_total: records.length,
              enabled_user_count: 1,
              max_id: records[0]?.id ?? 0,
              stored_bytes: 2_684_354_560,
              disk_total_bytes: 107_374_182_400,
              disk_used_bytes: 42_949_672_960,
              disk_free_bytes: 64_424_509_440,
              disk_used_percent: 40,
            },
          },
        },
      }
    }
    if (url === '/api/chat_records/targets') {
      return {
        data: {
          success: true,
          message: '',
          data: {
            targets: [],
            stats: {
              stored_total: records.length,
              enabled_user_count: 1,
              max_id: records[0]?.id ?? 0,
              stored_bytes: 2_684_354_560,
            },
          },
        },
      }
    }
    throw new Error(`Unexpected GET ${url}`)
  })

  const postSpy = vi.spyOn(api, 'post').mockImplementation(async (url) => {
    if (url === '/api/chat_records/vault/challenge') {
      return {
        data: {
          success: true,
          message: '',
          data: {
            flow_token: 'flow-unlock-direct-del',
            challenge: 'chal-direct-del',
            context_hash: '',
            user_id: 1,
            session_id: 'sid-direct-del',
            expires_at: 1797200000,
          },
        },
      }
    }
    if (url === '/api/chat_records/vault/unlock') {
      unlocked = true
      return {
        data: {
          success: true,
          message: '',
          data: {
            configured: true,
            fingerprint: GO_VECTOR_KEY_FILE.fingerprint,
            unlocked: true,
            unlock_expires_at: 1797200000,
          },
        },
      }
    }
    if (url === '/api/chat_records/delete') {
      const count = records.length
      records = []
      return {
        data: {
          success: true,
          message: '',
          data: {
            deleted: count,
            has_more: false,
            truncated: false,
          },
        },
      }
    }
    throw new Error(`Unexpected POST ${url}`)
  })

  renderChatRecords()
  const gateInput = (await screen.findByLabelText(
    'Select Local Private Key File'
  )) as HTMLInputElement
  await userEvent.upload(
    gateInput,
    makeJsonFile(GO_VECTOR_KEY_FILE, 'vault-key.json')
  )
  expect(await screen.findByText('Explain how caching works')).toBeVisible()

  await userEvent.click(screen.getByRole('button', { name: 'Clear All' }))
  expect(
    await screen.findByText(
      'You have not exported these chat records yet. Deleting them permanently cannot be undone!'
    )
  ).toBeVisible()

  const confirmBtn = screen.getByRole('button', {
    name: 'Confirm Delete (≤ #42)',
  })
  expect(confirmBtn).toBeDisabled()

  await userEvent.click(
    screen.getByRole('checkbox', {
      name: 'I understand these records have not been exported and confirm permanent deletion',
    })
  )
  await waitFor(() => expect(confirmBtn).toBeEnabled())
  await userEvent.click(confirmBtn)

  await waitFor(() =>
    expect(postSpy).toHaveBeenCalledWith(
      '/api/chat_records/delete',
      expect.objectContaining({
        delete_all: true,
        max_id: 42,
        batch_limit: 20000,
      }),
      expect.anything()
    )
  )
})
