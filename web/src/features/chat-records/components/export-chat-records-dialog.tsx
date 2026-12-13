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
  CheckCircle2,
  Download,
  KeyRound,
  Loader2,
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
import { handleServerError } from '@/lib/handle-server-error'
import { requireServerSuccess } from '@/lib/server-error-message'

import {
  createChatVaultChallenge,
  exportChatRecords,
  triggerBlobDownload,
} from '../api'
import {
  buildExportedChatRecordsBlob,
  decryptChatRecordWireItem,
  formatShortFingerprint,
  parseLocalVaultKeyFile,
  signVaultChallenge,
  type LoadedLocalVaultKey,
} from '../lib/vault-crypto'
import type { ChatRecordExportFormat, ChatVaultExportContext } from '../types'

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
  onCompleted: (deletedCount: number) => void
  onVaultLocked?: () => void
}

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

export function ExportChatRecordsDialog(props: ExportChatRecordsDialogProps) {
  const { t } = useTranslation()
  const fileInputRef = useRef<HTMLInputElement>(null)

  const [format, setFormat] = useState<ChatRecordExportFormat>('markdown')
  const [deleteAfterExport, setDeleteAfterExport] = useState(true)
  const [verifiedKey, setVerifiedKey] = useState<LoadedLocalVaultKey | null>(
    null
  )
  const [keyError, setKeyError] = useState<string | null>(null)
  const [isExporting, setIsExporting] = useState(false)

  // Always clear per-export private key verification whenever dialog opens/closes.
  useEffect(() => {
    if (!props.open) {
      setVerifiedKey(null)
      setKeyError(null)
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

  const handleConfirm = async () => {
    if (!verifiedKey) {
      setKeyError(
        t('Please select your local private key file before exporting.')
      )
      return
    }
    setIsExporting(true)
    setKeyError(null)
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

      const exportRes = requireServerSuccess(
        await exportChatRecords({
          ...exportContext,
          vault_flow_token: challengeRes.data.flow_token,
          vault_signature: signature,
        })
      )

      const decryptedItems = await Promise.all(
        exportRes.data.items.map((wire) =>
          decryptChatRecordWireItem(verifiedKey.encryptPrivateKey, wire)
        )
      )
      const { blob, filename } = buildExportedChatRecordsBlob(
        decryptedItems,
        exportRes.data.format
      )
      triggerBlobDownload(blob, filename)

      if (deleteAfterExport) {
        toast.success(
          t(
            'Exported {{exported}} chat record(s) and deleted {{deleted}} from the server.',
            {
              exported: exportRes.data.exported_count,
              deleted: exportRes.data.deleted_count,
            }
          )
        )
      } else {
        toast.success(
          t('Exported {{exported}} chat record(s).', {
            exported: exportRes.data.exported_count,
          })
        )
      }
      setVerifiedKey(null)
      props.onCompleted(exportRes.data.deleted_count)
      props.onOpenChange(false)
    } catch (error) {
      if (isVaultLockedAxiosError(error)) {
        props.onOpenChange(false)
        props.onVaultLocked?.()
      }
      handleServerError(error, t('Failed to export chat records'))
    } finally {
      setIsExporting(false)
    }
  }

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
          ? t('Export {{count}} selected chat record(s).', {
              count: props.selectedIds.length,
            })
          : t('Export {{count}} chat record(s) matching current filters.', {
              count: props.totalFiltered,
            })
      }
      contentClassName='sm:max-w-lg'
      footer={
        <>
          <Button
            type='button'
            variant='outline'
            disabled={isExporting}
            onClick={() => props.onOpenChange(false)}
          >
            {t('Cancel')}
          </Button>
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
            {deleteAfterExport ? t('Export & Delete') : t('Export')}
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
            {t('Export Format')}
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
                'Remove the exported conversations from the server immediately after export.'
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

        {deleteAfterExport && (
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
