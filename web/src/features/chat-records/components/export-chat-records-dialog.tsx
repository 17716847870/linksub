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
import {
  AlertTriangle,
  Archive,
  CheckCircle2,
  Download,
  KeyRound,
  Loader2,
  Square,
  Upload,
} from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { Dialog } from '@/components/dialog'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Label } from '@/components/ui/label'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { Switch } from '@/components/ui/switch'
import { toIntlLocale } from '@/i18n/languages'
import { formatNumber } from '@/lib/format'
import { handleServerError } from '@/lib/handle-server-error'
import { requireServerSuccess } from '@/lib/server-error-message'

import {
  cancelChatRecordsExport,
  createChatVaultChallenge,
  fetchChatRecordsExportChunkBinary,
  finishChatRecordsExport,
  startChatRecordsExport,
} from '../api'
import {
  decryptChatRecordBinaryItem,
  formatShortFingerprint,
  parseLocalVaultKeyFile,
  signVaultChallenge,
  type LoadedLocalVaultKey,
} from '../lib/vault-crypto'
import {
  buildArchiveBaseName,
  ChatRecordArchiveExporter,
  createMemoryBlobZipSink,
  openDirectDiskZipSink,
  supportsDirectDiskStreamExport,
} from '../lib/zip-stream'
import type {
  ChatExportDecodedChunk,
  ChatRecordExportFormat,
  ChatVaultExportContext,
} from '../types'

export interface ChatRecordsExportCompletedResult {
  exportedCount: number
  deletedCount: number
  deleteAfterExport: boolean
  snapshotMaxId: number
  cancelled: boolean
}

interface ExportChatRecordsDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  expectedFingerprint: string
  selectedIds: number[]
  filterPayload: Omit<
    ChatVaultExportContext,
    'format' | 'delete_after_export' | 'ids'
  >
  totalFiltered: number
  onCompleted: (result: ChatRecordsExportCompletedResult) => void
  onVaultLocked?: () => void
}

interface ExportProgressState {
  exported: number
  total: number
  deleted: number
  compressedBytes: number
  recordsPerSec: number
  stopping: boolean
}

const EXPORT_PREFETCH_CONCURRENCY = 3
const EXPORT_MAX_BUFFERED_CHUNKS = 4
const EXPORT_BATCH_SIZE = 1000

const FORMAT_LABELS: Record<ChatRecordExportFormat, string> = {
  markdown: 'Markdown (.md) — Easy to read',
  json: 'JSON (.json) — Structured array',
  jsonl: 'JSONL (.jsonl) — One record per line',
}

function isVaultLockedAxiosError(error: unknown): boolean {
  const code = (
    error as { response?: { data?: { code?: string } } } | undefined
  )?.response?.data?.code
  return code === 'CHAT_VAULT_LOCKED' || code === 'CHAT_VAULT_NOT_CONFIGURED'
}

function formatArchiveBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) {
    return '0 B'
  }
  const units = ['B', 'KB', 'MB', 'GB', 'TB']
  let value = bytes
  let idx = 0
  while (value >= 1024 && idx < units.length - 1) {
    value /= 1024
    idx++
  }
  let decimals = 2
  if (idx === 0) {
    decimals = 0
  } else if (value >= 100) {
    decimals = 1
  }
  return `${value.toFixed(decimals)} ${units[idx]}`
}

export function ExportChatRecordsDialog(props: ExportChatRecordsDialogProps) {
  const { t, i18n } = useTranslation()
  const locale = toIntlLocale(i18n.resolvedLanguage || i18n.language)
  const fileInputRef = useRef<HTMLInputElement>(null)
  const cancelRequestedRef = useRef(false)
  const wakeConsumerRef = useRef<(() => void) | null>(null)

  const [format, setFormat] = useState<ChatRecordExportFormat>('markdown')
  const [deleteAfterExport, setDeleteAfterExport] = useState(true)
  const [verifiedKey, setVerifiedKey] = useState<LoadedLocalVaultKey | null>(
    null
  )
  const [keyError, setKeyError] = useState<string | null>(null)
  const [isExporting, setIsExporting] = useState(false)
  const [progress, setProgress] = useState<ExportProgressState | null>(null)

  const directDiskAvailable = supportsDirectDiskStreamExport()

  // Always clear per-export private key verification whenever dialog closes.
  useEffect(() => {
    if (!props.open) {
      setVerifiedKey(null)
      setKeyError(null)
      setProgress(null)
      cancelRequestedRef.current = false
      if (fileInputRef.current) {
        fileInputRef.current.value = ''
      }
    }
  }, [props.open])

  const hasSelection = props.selectedIds.length > 0
  const targetCount = hasSelection
    ? props.selectedIds.length
    : props.totalFiltered

  const handleSelectKeyFile = async (file: File) => {
    setKeyError(null)
    setVerifiedKey(null)
    try {
      const raw = await file.text()
      const loaded = await parseLocalVaultKeyFile(raw, file.name)
      if (
        props.expectedFingerprint &&
        loaded.fingerprint !== props.expectedFingerprint.toLowerCase()
      ) {
        throw new Error(
          t(
            'This private key file does not match the fingerprint configured on this server.'
          )
        )
      }
      setVerifiedKey(loaded)
    } catch (error) {
      setKeyError(
        error instanceof Error
          ? error.message
          : t('Invalid local private key file')
      )
    } finally {
      if (fileInputRef.current) {
        fileInputRef.current.value = ''
      }
    }
  }

  const handleStopExport = () => {
    cancelRequestedRef.current = true
    setProgress((prev) => (prev ? { ...prev, stopping: true } : prev))
    wakeConsumerRef.current?.()
  }

  const handleConfirm = async () => {
    if (!verifiedKey) {
      setKeyError(
        t('Please select your local private key file before exporting.')
      )
      return
    }

    const baseName = buildArchiveBaseName()
    const zipFilename = `${baseName}.zip`

    // Open Save As picker synchronously within the click gesture when supported (Chrome/Edge)
    // so arbitrarily large ZIP archives (500k+ records / multi-GB) stream straight to disk.
    let sink
    let directDisk = false
    if (directDiskAvailable) {
      try {
        const opened = await openDirectDiskZipSink(zipFilename)
        if (opened) {
          sink = opened.sink
          directDisk = true
        }
      } catch (error) {
        if (error instanceof DOMException && error.name === 'AbortError') {
          return
        }
        // Fall back to volume-split Blob download if save picker fails.
      }
    }
    if (!sink) {
      sink = createMemoryBlobZipSink(zipFilename).sink
    }

    setIsExporting(true)
    setKeyError(null)
    cancelRequestedRef.current = false

    const exporter = new ChatRecordArchiveExporter({
      baseName,
      format,
      fingerprint: verifiedKey.fingerprint,
      sink,
      directDisk,
    })

    let activeJobToken = ''
    let deletedTotal = 0
    let snapshotMaxId = 0

    try {
      const exportContext: ChatVaultExportContext = hasSelection
        ? {
            format,
            delete_after_export: deleteAfterExport,
            ids: props.selectedIds,
          }
        : {
            format,
            delete_after_export: deleteAfterExport,
            ...props.filterPayload,
          }

      const challengeRes = requireServerSuccess(
        await createChatVaultChallenge({
          purpose: 'export',
          export_context: exportContext,
        })
      )

      const signature = await signVaultChallenge(verifiedKey.signPrivateKey, {
        purpose: 'export',
        userId: challengeRes.data.user_id,
        sessionId: challengeRes.data.session_id,
        challenge: challengeRes.data.challenge,
        contextHash: challengeRes.data.context_hash,
      })

      const startRes = requireServerSuccess(
        await startChatRecordsExport({
          ...exportContext,
          vault_flow_token: challengeRes.data.flow_token,
          vault_signature: signature,
        })
      )

      activeJobToken = startRes.data.job_token
      snapshotMaxId = startRes.data.snapshot_max_id
      const totalToExport = startRes.data.total_count
      const exportStartedAt = performance.now()
      setProgress({
        exported: 0,
        total: totalToExport,
        deleted: 0,
        compressedBytes: 0,
        recordsPerSec: 0,
        stopping: false,
      })

      // Pipelined binary prefetch: keep up to 3 chunks downloading in parallel over the
      // network while the browser decrypts and compresses previously arrived chunks in
      // strict batch_seq order. Server deletion is only acknowledged AFTER local write.
      const readyToAckSeqs: number[] = []
      const bufferedChunks = new Map<number, ChatExportDecodedChunk>()
      const inFlight = new Set<Promise<void>>()
      let nextExpectedSeq = 1
      let serverExhausted = false
      let seenMultiChunk = totalToExport > 20
      let cancelled = false
      let fetchError: unknown = null
      let writtenTotal = 0
      let serverTotalCount = totalToExport

      let notifyConsumer: (() => void) | null = null
      const wakeConsumer = () => {
        if (notifyConsumer) {
          const resolve = notifyConsumer
          notifyConsumer = null
          resolve()
        }
      }
      wakeConsumerRef.current = wakeConsumer
      const waitForChunkEvent = () =>
        new Promise<void>((resolve) => {
          notifyConsumer = resolve
        })

      const launchPrefetches = () => {
        const concurrency = seenMultiChunk ? EXPORT_PREFETCH_CONCURRENCY : 1
        while (
          !serverExhausted &&
          !cancelRequestedRef.current &&
          fetchError === null &&
          inFlight.size < concurrency &&
          inFlight.size + bufferedChunks.size < EXPORT_MAX_BUFFERED_CHUNKS
        ) {
          const ackSeqs = readyToAckSeqs.splice(0, readyToAckSeqs.length)
          const requestPromise = fetchChatRecordsExportChunkBinary({
            job_token: activeJobToken,
            ack_delete_last_batch: false,
            ack_batch_seqs: ackSeqs.length > 0 ? ackSeqs : undefined,
            batch_size: EXPORT_BATCH_SIZE,
          })
            .then((chunk) => {
              deletedTotal = Math.max(deletedTotal, chunk.deleted_count)
              if (chunk.total_count > 0) {
                serverTotalCount = chunk.total_count
              }
              if (chunk.has_more) {
                seenMultiChunk = true
              } else {
                serverExhausted = true
              }
              if (chunk.batch_seq > 0 && chunk.items.length > 0) {
                bufferedChunks.set(chunk.batch_seq, chunk)
              }
            })
            .catch((err) => {
              if (fetchError === null) {
                fetchError = err
              }
            })
            .finally(() => {
              inFlight.delete(requestPromise)
              launchPrefetches()
              wakeConsumer()
            })
          inFlight.add(requestPromise)
        }
      }

      launchPrefetches()

      for (;;) {
        if (cancelRequestedRef.current) {
          cancelled = true
          break
        }
        if (fetchError !== null) {
          break
        }

        const nextChunk = bufferedChunks.get(nextExpectedSeq)
        if (nextChunk) {
          bufferedChunks.delete(nextExpectedSeq)
          const currentSeq = nextExpectedSeq
          nextExpectedSeq++
          // Immediately refill the download pipeline before spending CPU on decrypt/ZIP.
          launchPrefetches()

          const decryptedItems = await Promise.all(
            nextChunk.items.map((item) =>
              decryptChatRecordBinaryItem(verifiedKey.encryptPrivateKey, item)
            )
          )
          await exporter.appendRecords(decryptedItems)
          writtenTotal += decryptedItems.length
          if (deleteAfterExport) {
            readyToAckSeqs.push(currentSeq)
          }

          const elapsedSec = Math.max(
            0.05,
            (performance.now() - exportStartedAt) / 1000
          )
          setProgress({
            exported: writtenTotal,
            total: serverTotalCount,
            deleted: deletedTotal,
            compressedBytes: exporter.writtenCompressedBytes,
            recordsPerSec: Math.round(writtenTotal / elapsedSec),
            stopping: cancelRequestedRef.current,
          })

          launchPrefetches()
          continue
        }

        if (inFlight.size === 0 && !bufferedChunks.has(nextExpectedSeq)) {
          break
        }

        await waitForChunkEvent()
      }

      wakeConsumerRef.current = null

      if (inFlight.size > 0) {
        await Promise.allSettled(inFlight)
      }

      if (fetchError !== null && !cancelled) {
        throw fetchError
      }

      if (cancelled) {
        const cancelRes = await cancelChatRecordsExport({
          job_token: activeJobToken,
        })
        activeJobToken = ''
        const archiveStats = await exporter.finish()
        const finalDeleted = cancelRes.data?.deleted_count ?? deletedTotal
        toast.info(
          t(
            'Export stopped: saved {{exported}} record(s) to ZIP; remaining records stay safely on the server.',
            { exported: archiveStats.totalRecords }
          )
        )
        setVerifiedKey(null)
        props.onCompleted({
          exportedCount: archiveStats.totalRecords,
          deletedCount: finalDeleted,
          deleteAfterExport,
          snapshotMaxId,
          cancelled: true,
        })
        props.onOpenChange(false)
        return
      }

      // Flush and close the ZIP archive to disk BEFORE acknowledging deletion of remaining batches.
      const archiveStats = await exporter.finish()
      const finalAckSeqs = readyToAckSeqs.splice(0, readyToAckSeqs.length)
      const finishRes = requireServerSuccess(
        await finishChatRecordsExport({
          job_token: activeJobToken,
          ack_delete_last_batch: deleteAfterExport && finalAckSeqs.length > 0,
          ack_batch_seqs: finalAckSeqs.length > 0 ? finalAckSeqs : undefined,
        })
      )
      activeJobToken = ''
      deletedTotal = finishRes.data.deleted_count
      const finalSnapshotMaxId = finishRes.data.snapshot_max_id ?? snapshotMaxId

      if (deleteAfterExport) {
        toast.success(
          t(
            'Exported {{exported}} chat record(s) into ZIP ({{parts}} part file(s)) and safely deleted {{deleted}} from the server.',
            {
              exported: finishRes.data.exported_count,
              parts: archiveStats.totalParts,
              deleted: finishRes.data.deleted_count,
            }
          )
        )
      } else {
        toast.success(
          t(
            'Exported {{exported}} chat record(s) into ZIP ({{parts}} part file(s)).',
            {
              exported: finishRes.data.exported_count,
              parts: archiveStats.totalParts,
            }
          )
        )
      }

      setVerifiedKey(null)
      props.onCompleted({
        exportedCount: finishRes.data.exported_count,
        deletedCount: deletedTotal,
        deleteAfterExport,
        snapshotMaxId: finalSnapshotMaxId,
        cancelled: false,
      })
      props.onOpenChange(false)
    } catch (error) {
      if (activeJobToken) {
        await cancelChatRecordsExport({ job_token: activeJobToken }).catch(
          () => {}
        )
      }
      await exporter.abort().catch(() => {})
      if (deletedTotal > 0) {
        props.onCompleted({
          exportedCount: 0,
          deletedCount: deletedTotal,
          deleteAfterExport,
          snapshotMaxId,
          cancelled: true,
        })
      }
      if (isVaultLockedAxiosError(error)) {
        props.onOpenChange(false)
        props.onVaultLocked?.()
      }
      handleServerError(error, t('Failed to export chat records'))
    } finally {
      wakeConsumerRef.current = null
      setIsExporting(false)
      setProgress(null)
      cancelRequestedRef.current = false
    }
  }

  const progressPercent =
    progress && progress.total > 0
      ? Math.min(100, Math.round((progress.exported / progress.total) * 100))
      : 0

  return (
    <Dialog
      open={props.open}
      onOpenChange={(open) => {
        if (!isExporting) {
          props.onOpenChange(open)
        }
      }}
      title={t('Export Chat Records')}
      description={
        hasSelection
          ? t('Export {{count}} selected chat record(s) as a ZIP archive.', {
              count: formatNumber(props.selectedIds.length, locale),
            })
          : t(
              'Export all {{count}} chat record(s) matching current filters as a ZIP archive.',
              {
                count: formatNumber(props.totalFiltered, locale),
              }
            )
      }
      contentClassName='sm:max-w-lg'
      footer={
        <>
          {isExporting ? (
            <Button
              type='button'
              variant='destructive'
              disabled={progress?.stopping}
              onClick={handleStopExport}
            >
              <Square className='size-3.5' />
              {progress?.stopping ? t('Stopping...') : t('Stop Export')}
            </Button>
          ) : (
            <Button
              type='button'
              variant='outline'
              onClick={() => props.onOpenChange(false)}
            >
              {t('Cancel')}
            </Button>
          )}
          <Button
            type='button'
            variant={deleteAfterExport ? 'destructive' : 'default'}
            disabled={isExporting || targetCount === 0 || !verifiedKey}
            onClick={() => {
              void handleConfirm()
            }}
          >
            {isExporting ? (
              <Loader2 className='size-4 animate-spin' />
            ) : (
              <Download className='size-4' />
            )}
            {deleteAfterExport
              ? t('Export ZIP & Delete')
              : t('Export ZIP Archive')}
          </Button>
        </>
      }
    >
      <div className='space-y-4'>
        <input
          ref={fileInputRef}
          type='file'
          accept='.json,application/json'
          className='hidden'
          aria-label={t('Verify Local Private Key for Export')}
          onChange={(event) => {
            const file = event.target.files?.[0]
            if (file) {
              void handleSelectKeyFile(file)
            }
          }}
        />

        <div className='space-y-1.5'>
          <Label htmlFor='chat-records-export-format'>
            {t('Export Format (inside ZIP)')}
          </Label>
          <Select
            value={format}
            onValueChange={(value) => {
              if (
                value === 'markdown' ||
                value === 'json' ||
                value === 'jsonl'
              ) {
                setFormat(value)
              }
            }}
            disabled={isExporting}
          >
            <SelectTrigger id='chat-records-export-format' className='w-full'>
              <SelectValue>{t(FORMAT_LABELS[format])}</SelectValue>
            </SelectTrigger>
            <SelectContent>
              <SelectItem value='markdown'>
                {t(FORMAT_LABELS.markdown)}
              </SelectItem>
              <SelectItem value='json'>{t(FORMAT_LABELS.json)}</SelectItem>
              <SelectItem value='jsonl'>{t(FORMAT_LABELS.jsonl)}</SelectItem>
            </SelectContent>
          </Select>
        </div>

        <Alert>
          <Archive className='size-4' />
          <AlertDescription>
            {directDiskAvailable
              ? t(
                  'All matching records are streamed in small low-impact batches, decrypted locally in your browser, split into 5,000-record files, and written directly to a local .zip archive without impacting live traffic.'
                )
              : t(
                  'All matching records are streamed in small low-impact batches, decrypted locally in your browser, and packaged into .zip archives (auto-split into volumes if very large) without impacting live traffic.'
                )}
          </AlertDescription>
        </Alert>

        <div className='bg-muted/30 flex items-center justify-between gap-3 rounded-lg border px-3 py-2.5'>
          <div className='space-y-0.5'>
            <Label
              htmlFor='chat-records-delete-after-export'
              className='text-sm'
            >
              {t('Delete exported records from server')}
            </Label>
            <p className='text-muted-foreground text-xs'>
              {t(
                'Each batch is gently deleted only after it has been decrypted and written locally.'
              )}
            </p>
          </div>
          <Switch
            id='chat-records-delete-after-export'
            checked={deleteAfterExport}
            disabled={isExporting}
            onCheckedChange={setDeleteAfterExport}
          />
        </div>

        {/* Mandatory per-export local private key verification */}
        <div className='space-y-2 rounded-lg border p-3'>
          <div className='flex items-center justify-between gap-2'>
            <div className='flex items-center gap-1.5 text-sm font-medium'>
              <KeyRound className='text-primary size-4' aria-hidden='true' />
              <span>{t('Verify Local Private Key (Required)')}</span>
            </div>
            <Button
              type='button'
              variant='outline'
              size='sm'
              disabled={isExporting}
              onClick={() => fileInputRef.current?.click()}
            >
              <Upload className='size-3.5' />
              {verifiedKey ? t('Change Key File') : t('Select Key File')}
            </Button>
          </div>
          <p className='text-muted-foreground text-xs'>
            {t(
              'Every export requires re-selecting your local private key file to sign a one-time export verification challenge and decrypt exported messages locally.'
            )}
          </p>

          {verifiedKey && (
            <div className='flex items-center gap-2 rounded-md border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-1.5 text-xs text-emerald-700 dark:text-emerald-300'>
              <CheckCircle2 className='size-4 shrink-0' aria-hidden='true' />
              <span className='truncate'>
                {t('Key verified: {{name}} ({{fingerprint}})', {
                  name: verifiedKey.fileName || 'vault-key.json',
                  fingerprint: formatShortFingerprint(verifiedKey.fingerprint),
                })}
              </span>
            </div>
          )}

          {keyError && (
            <Alert variant='destructive'>
              <AlertTriangle className='size-4' />
              <AlertDescription>{keyError}</AlertDescription>
            </Alert>
          )}
        </div>

        {/* Live streaming export progress */}
        {progress && (
          <div className='bg-muted/30 space-y-2 rounded-lg border p-3'>
            <div className='flex items-center justify-between text-xs'>
              <span className='font-medium'>
                {t(
                  'Exporting {{exported}} / {{total}} records ({{percent}}%)',
                  {
                    exported: formatNumber(progress.exported, locale),
                    total: formatNumber(progress.total, locale),
                    percent: progressPercent,
                  }
                )}
              </span>
              <span className='text-muted-foreground tabular-nums'>
                {progress.recordsPerSec > 0
                  ? `${t('{{rate}} records/s', {
                      rate: formatNumber(progress.recordsPerSec, locale),
                    })} · ${formatArchiveBytes(progress.compressedBytes)}`
                  : formatArchiveBytes(progress.compressedBytes)}
              </span>
            </div>
            <div
              className='bg-muted h-2 w-full overflow-hidden rounded-full'
              role='progressbar'
              aria-label={t('Export progress')}
              aria-valuenow={progressPercent}
              aria-valuemin={0}
              aria-valuemax={100}
            >
              <div
                className='bg-primary h-full rounded-full transition-all duration-150'
                style={{ width: `${progressPercent}%` }}
              />
            </div>
            {deleteAfterExport && (
              <div className='text-muted-foreground text-xs tabular-nums'>
                {t('Safely deleted from server so far: {{count}}', {
                  count: formatNumber(progress.deleted, locale),
                })}
              </div>
            )}
          </div>
        )}

        {deleteAfterExport && !progress && (
          <Alert variant='destructive'>
            <AlertTriangle className='size-4' />
            <AlertDescription>
              {t(
                'Exported messages will be permanently deleted from the server after download. Usage logs are not affected.'
              )}
            </AlertDescription>
          </Alert>
        )}
      </div>
    </Dialog>
  )
}
