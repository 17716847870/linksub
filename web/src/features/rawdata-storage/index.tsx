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
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  AlertTriangle,
  CloudUpload,
  Database,
  FlaskConical,
  HardDrive,
  RefreshCw,
  Save,
  Upload,
} from 'lucide-react'
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { ConfirmDialog } from '@/components/confirm-dialog'
import { ErrorState } from '@/components/error-state'
import { SectionPageLayout } from '@/components/layout'
import { LoadingState } from '@/components/loading-state'
import { StatusBadge } from '@/components/status-badge'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { Label } from '@/components/ui/label'
import { Switch } from '@/components/ui/switch'
import { toIntlLocale } from '@/i18n/languages'
import { formatNumber } from '@/lib/format'
import { handleServerError } from '@/lib/handle-server-error'
import { requireServerSuccess } from '@/lib/server-error-message'

import {
  flushRawDataBuffers,
  getRawDataStatus,
  retryRawDataUpload,
  testRawDataS3Connection,
  updateRawDataConfig,
} from './api'
import { BuffersAndHistoryTabs } from './components/buffers-and-history-tabs'
import { CaptureConfigCard } from './components/capture-config-card'
import { S3ConfigCard } from './components/s3-config-card'
import { StorageStructurePreview } from './components/storage-structure-preview'
import { configViewToFormState, formatRawDataBytes } from './lib/format'
import type {
  RawDataConfigUpdatePayload,
  RawDataS3TestResult,
} from './types'

export function RawDataStoragePage() {
  const { t, i18n } = useTranslation()
  const locale = toIntlLocale(i18n.resolvedLanguage || i18n.language)
  const queryClient = useQueryClient()

  const [autoRefresh, setAutoRefresh] = useState(true)
  const [form, setForm] = useState<RawDataConfigUpdatePayload | null>(null)
  const [dirty, setDirty] = useState(false)
  const [testResult, setTestResult] = useState<RawDataS3TestResult | null>(null)
  const [flushDialogMode, setFlushDialogMode] = useState<
    'dry_run' | 'upload' | null
  >(null)
  const [retryingId, setRetryingId] = useState<string | null>(null)

  const statusQuery = useQuery({
    queryKey: ['upstream-rawdata-status'],
    queryFn: async () => {
      const response = requireServerSuccess(await getRawDataStatus())
      if (!response.data) {
        throw new Error(t('Failed to load rawdata storage status'))
      }
      return response.data
    },
    refetchInterval: autoRefresh ? 15_000 : false,
  })

  useEffect(() => {
    if (statusQuery.data && !dirty) {
      setForm(configViewToFormState(statusQuery.data.config))
    }
  }, [statusQuery.data, dirty])

  const saveMutation = useMutation({
    mutationFn: async (payload: RawDataConfigUpdatePayload) =>
      requireServerSuccess(await updateRawDataConfig(payload)),
    onSuccess: async (res) => {
      toast.success(t('Rawdata storage configuration saved'))
      setDirty(false)
      if (res.data) {
        setForm(configViewToFormState(res.data.config))
        queryClient.setQueryData(['upstream-rawdata-status'], res.data)
      } else {
        await queryClient.invalidateQueries({
          queryKey: ['upstream-rawdata-status'],
        })
      }
    },
    onError: (error) => {
      handleServerError(error, t('Failed to save rawdata storage configuration'))
    },
  })

  const testS3Mutation = useMutation({
    mutationFn: async (payload: RawDataConfigUpdatePayload) =>
      testRawDataS3Connection(payload),
    onSuccess: (res) => {
      if (res.data) {
        setTestResult(res.data)
      }
      if (res.success) {
        toast.success(t('S3 bucket is reachable (read-only check)'))
      } else {
        toast.error(res.message || t('S3 connection check failed'))
      }
    },
    onError: (error) => {
      handleServerError(error, t('S3 connection check failed'))
    },
  })

  const flushMutation = useMutation({
    mutationFn: async (dryRun: boolean) =>
      requireServerSuccess(await flushRawDataBuffers(dryRun)),
    onSuccess: async (res) => {
      setFlushDialogMode(null)
      const count = res.data?.sealed_count ?? 0
      if (res.data?.dry_run) {
        toast.success(
          t('Dry-run rolled {{count}} JSONL shards locally (no data uploaded)', {
            count,
          })
        )
      } else {
        toast.success(
          t('Sealed {{count}} JSONL shards and queued for S3 upload', { count })
        )
      }
      await queryClient.invalidateQueries({
        queryKey: ['upstream-rawdata-status'],
      })
    },
    onError: (error) => {
      handleServerError(error, t('Failed to flush active JSONL buffers'))
    },
  })

  const retryMutation = useMutation({
    mutationFn: async (params: { id: string; dryRun: boolean }) =>
      requireServerSuccess(await retryRawDataUpload(params.id, params.dryRun)),
    onSuccess: async () => {
      toast.success(t('Upload shard queued for retry'))
      setRetryingId(null)
      await queryClient.invalidateQueries({
        queryKey: ['upstream-rawdata-status'],
      })
    },
    onError: (error) => {
      setRetryingId(null)
      handleServerError(error, t('Failed to retry S3 upload'))
    },
  })

  const handlePatchForm = (patch: Partial<RawDataConfigUpdatePayload>) => {
    setForm((prev) => (prev ? { ...prev, ...patch } : prev))
    setDirty(true)
  }

  const handleSave = () => {
    if (!form) return
    saveMutation.mutate(form)
  }

  const handleTestS3 = () => {
    if (!form) return
    setTestResult(null)
    testS3Mutation.mutate(form)
  }

  const handleRetryUpload = (id: string, dryRun: boolean) => {
    setRetryingId(id)
    retryMutation.mutate({ id, dryRun })
  }

  const data = statusQuery.data
  const activeForm = form ?? (data ? configViewToFormState(data.config) : null)

  let s3StatusVariant: 'purple' | 'info' | 'neutral' = 'neutral'
  let s3StatusLabel = t('S3 Disabled')
  if (data?.config.s3_dry_run) {
    s3StatusVariant = 'purple'
    s3StatusLabel = t('S3 Dry-Run')
  } else if (data?.config.s3_enabled) {
    s3StatusVariant = 'info'
    s3StatusLabel = t('S3 Active')
  }

  let flushDialogDesc = t(
    'This seals all active local JSONL files and uploads them to the configured Amazon S3 bucket immediately.'
  )
  if (flushDialogMode === 'dry_run') {
    flushDialogDesc = t(
      'This seals currently open JSONL files locally and generates target S3 paths without sending any data to Amazon S3.'
    )
  } else if (activeForm?.s3_dry_run || !activeForm?.s3_enabled) {
    flushDialogDesc = t(
      'S3 upload is currently disabled or in Dry-Run mode. Active JSONL buffers will only be sealed locally without uploading.'
    )
  }

  return (
    <SectionPageLayout stackActionsOnMobile>
      <SectionPageLayout.Title>
        {t('Rawdata JSONL & S3 Storage')}
      </SectionPageLayout.Title>

      <SectionPageLayout.Actions>
        <div className='flex items-center gap-2'>
          <Switch
            id='rawdata-auto-refresh'
            checked={autoRefresh}
            onCheckedChange={setAutoRefresh}
          />
          <Label htmlFor='rawdata-auto-refresh' className='text-xs'>
            {t('Auto Refresh')}
          </Label>
        </div>

        <Button
          type='button'
          variant='outline'
          size='sm'
          disabled={statusQuery.isFetching}
          onClick={() => statusQuery.refetch()}
        >
          <RefreshCw
            className={
              statusQuery.isFetching ? 'size-4 animate-spin' : 'size-4'
            }
            aria-hidden='true'
          />
          {t('Refresh')}
        </Button>

        <Button
          type='button'
          variant='outline'
          size='sm'
          disabled={!data || flushMutation.isPending}
          onClick={() => setFlushDialogMode('dry_run')}
        >
          <FlaskConical className='size-4' aria-hidden='true' />
          {t('Dry-Run Rollover')}
        </Button>

        <Button
          type='button'
          variant='outline'
          size='sm'
          disabled={!data || flushMutation.isPending}
          onClick={() => setFlushDialogMode('upload')}
        >
          <Upload className='size-4' aria-hidden='true' />
          {t('Flush & Upload Now')}
        </Button>

        <Button
          type='button'
          size='sm'
          disabled={!activeForm || !dirty || saveMutation.isPending}
          onClick={handleSave}
        >
          <Save className='size-4' aria-hidden='true' />
          {saveMutation.isPending ? t('Saving...') : t('Save Configuration')}
        </Button>
      </SectionPageLayout.Actions>

      <SectionPageLayout.Content>
        {statusQuery.isLoading && !data && <LoadingState />}
        {statusQuery.isError && !data && (
          <ErrorState
            message={t('Failed to load rawdata storage status')}
            onRetry={() => statusQuery.refetch()}
          />
        )}
        {data && activeForm && (
          <div className='space-y-4'>
            {activeForm.s3_dry_run && (
              <Alert>
                <FlaskConical className='size-4' aria-hidden='true' />
                <AlertTitle>{t('Dry-Run Mode Is Active')}</AlertTitle>
                <AlertDescription className='text-xs'>
                  {t(
                    'JSONL shards are rolled and verified locally with full S3 path previews, but no data is transmitted to Amazon S3.'
                  )}
                </AlertDescription>
              </Alert>
            )}

            <div className='grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4'>
              <Card>
                <CardContent className='flex items-center justify-between p-4'>
                  <div className='space-y-1'>
                    <p className='text-muted-foreground text-xs'>
                      {t('Capture & S3 Status')}
                    </p>
                    <div className='flex flex-wrap items-center gap-2'>
                      <StatusBadge
                        variant={data.config.enabled ? 'success' : 'neutral'}
                        label={
                          data.config.enabled ? t('Capturing') : t('Paused')
                        }
                        copyable={false}
                        showDot
                      />
                      <StatusBadge
                        variant={s3StatusVariant}
                        label={s3StatusLabel}
                        copyable={false}
                        showDot
                      />
                    </div>
                  </div>
                  <Database
                    className='text-muted-foreground size-5 shrink-0'
                    aria-hidden='true'
                  />
                </CardContent>
              </Card>

              <Card>
                <CardContent className='flex items-center justify-between p-4'>
                  <div className='space-y-1'>
                    <p className='text-muted-foreground text-xs'>
                      {t('Active Local Staging')}
                    </p>
                    <p className='font-mono text-lg font-semibold'>
                      {formatRawDataBytes(data.summary.active_bytes, locale)}
                    </p>
                    <p className='text-muted-foreground text-xs'>
                      {t('{{buffers}} buffers · {{records}} records', {
                        buffers: formatNumber(
                          data.summary.active_buffers,
                          locale
                        ),
                        records: formatNumber(
                          data.summary.active_records,
                          locale
                        ),
                      })}
                    </p>
                  </div>
                  <HardDrive
                    className='text-muted-foreground size-5 shrink-0'
                    aria-hidden='true'
                  />
                </CardContent>
              </Card>

              <Card>
                <CardContent className='flex items-center justify-between p-4'>
                  <div className='space-y-1'>
                    <p className='text-muted-foreground text-xs'>
                      {t('Uploaded to S3')}
                    </p>
                    <p className='font-mono text-lg font-semibold'>
                      {formatNumber(data.summary.uploaded_files, locale)}
                    </p>
                    <p className='text-muted-foreground text-xs'>
                      {formatRawDataBytes(data.summary.uploaded_bytes, locale)}{' '}
                      ·{' '}
                      {t('{{records}} records', {
                        records: formatNumber(
                          data.summary.uploaded_records,
                          locale
                        ),
                      })}
                    </p>
                  </div>
                  <CloudUpload
                    className='text-muted-foreground size-5 shrink-0'
                    aria-hidden='true'
                  />
                </CardContent>
              </Card>

              <Card>
                <CardContent className='flex items-center justify-between p-4'>
                  <div className='space-y-1'>
                    <p className='text-muted-foreground text-xs'>
                      {t('Queue & Failures')}
                    </p>
                    <p className='font-mono text-lg font-semibold'>
                      {formatNumber(data.summary.pending_uploads, locale)} /{' '}
                      <span
                        className={
                          data.summary.failed_uploads > 0
                            ? 'text-destructive'
                            : undefined
                        }
                      >
                        {formatNumber(data.summary.failed_uploads, locale)}
                      </span>
                    </p>
                    <p className='text-muted-foreground text-xs'>
                      {t('Pending · Failed · {{dryRun}} Dry-Run', {
                        dryRun: formatNumber(data.summary.dry_run_files, locale),
                      })}
                    </p>
                  </div>
                  <AlertTriangle
                    className='text-muted-foreground size-5 shrink-0'
                    aria-hidden='true'
                  />
                </CardContent>
              </Card>
            </div>

            <StorageStructurePreview
              bucket={activeForm.s3_bucket}
              prefix={activeForm.s3_prefix}
              models={activeForm.models}
              maxFileSizeGB={activeForm.max_file_size_gb}
              timezone={activeForm.timezone}
            />

            <S3ConfigCard
              form={activeForm}
              hasSecretAccessKey={data.config.has_secret_access_key}
              hasSessionToken={data.config.has_session_token}
              isTesting={testS3Mutation.isPending}
              testResult={testResult}
              onChange={handlePatchForm}
              onTestConnection={handleTestS3}
            />

            <CaptureConfigCard form={activeForm} onChange={handlePatchForm} />

            <BuffersAndHistoryTabs
              activeBuffers={data.active_buffers}
              uploadHistory={data.upload_history}
              dryRunActive={activeForm.s3_dry_run || !activeForm.s3_enabled}
              retryingId={retryingId}
              onRetryUpload={handleRetryUpload}
            />
          </div>
        )}

        <ConfirmDialog
          open={flushDialogMode !== null}
          onOpenChange={(open) => {
            if (!open) setFlushDialogMode(null)
          }}
          title={
            flushDialogMode === 'dry_run'
              ? t('Run Dry-Run JSONL Rollover?')
              : t('Flush & Upload Active JSONL Buffers?')
          }
          desc={flushDialogDesc}
          confirmText={
            flushDialogMode === 'dry_run'
              ? t('Run Dry-Run')
              : t('Flush & Upload')
          }
          isLoading={flushMutation.isPending}
          handleConfirm={() => {
            flushMutation.mutate(flushDialogMode === 'dry_run')
          }}
        />
      </SectionPageLayout.Content>
    </SectionPageLayout>
  )
}
