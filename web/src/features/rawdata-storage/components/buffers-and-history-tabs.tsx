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
import { FileJson2, History, RotateCw } from 'lucide-react'
import { useTranslation } from 'react-i18next'

import { CopyButton } from '@/components/copy-button'
import { EmptyState } from '@/components/empty-state'
import { StatusBadge, type StatusVariant } from '@/components/status-badge'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Progress } from '@/components/ui/progress'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { TitledCard } from '@/components/ui/titled-card'
import { toIntlLocale } from '@/i18n/languages'
import { formatNumber } from '@/lib/format'

import { formatRawDataBytes, formatRawDataTimestamp } from '../lib/format'
import type {
  RawDataActiveBuffer,
  RawDataUploadHistoryItem,
  RawDataUploadStatus,
} from '../types'

interface BuffersAndHistoryTabsProps {
  activeBuffers: RawDataActiveBuffer[]
  uploadHistory: RawDataUploadHistoryItem[]
  dryRunActive: boolean
  retryingId: string | null
  onRetryUpload: (id: string, dryRun: boolean) => void
}

function getUploadStatusMeta(status: RawDataUploadStatus): {
  variant: StatusVariant
  labelKey: string
} {
  switch (status) {
    case 'uploaded':
      return { variant: 'success', labelKey: 'Uploaded' }
    case 'uploading':
      return { variant: 'info', labelKey: 'Uploading' }
    case 'pending':
      return { variant: 'warning', labelKey: 'Pending' }
    case 'dry_run':
      return { variant: 'purple', labelKey: 'Dry-Run' }
    case 'staged':
      return { variant: 'neutral', labelKey: 'Staged Locally' }
    case 'failed':
      return { variant: 'danger', labelKey: 'Failed' }
  }
}

export function BuffersAndHistoryTabs(props: BuffersAndHistoryTabsProps) {
  const { t, i18n } = useTranslation()
  const locale = toIntlLocale(i18n.resolvedLanguage || i18n.language)

  return (
    <TitledCard
      title={t('Staging Buffers & Upload History')}
      description={t(
        'Inspect active per-model JSONL files on the server and monitor rolling uploads to S3.'
      )}
      icon={<History className='size-4' aria-hidden='true' />}
      disableHoverEffect
    >
      <Tabs defaultValue='buffers' className='space-y-4'>
        <TabsList>
          <TabsTrigger value='buffers' className='gap-1.5'>
            <FileJson2 className='size-3.5' aria-hidden='true' />
            {t('Active JSONL Buffers')}
            <Badge variant='secondary' className='ms-1 px-1.5 text-[11px]'>
              {formatNumber(props.activeBuffers.length, locale)}
            </Badge>
          </TabsTrigger>
          <TabsTrigger value='history' className='gap-1.5'>
            <History className='size-3.5' aria-hidden='true' />
            {t('Rollover & Upload History')}
            <Badge variant='secondary' className='ms-1 px-1.5 text-[11px]'>
              {formatNumber(props.uploadHistory.length, locale)}
            </Badge>
          </TabsTrigger>
        </TabsList>

        <TabsContent value='buffers'>
          {props.activeBuffers.length === 0 ? (
            <EmptyState
              title={t('No active JSONL buffers')}
              description={t(
                'When matching upstream conversations arrive in JSONL mode, active per-model files appear here until rolled.'
              )}
            />
          ) : (
            <div className='overflow-x-auto rounded-md border'>
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>{t('Date')}</TableHead>
                    <TableHead>{t('Model')}</TableHead>
                    <TableHead>{t('JSONL Filename & S3 Target')}</TableHead>
                    <TableHead className='text-end'>{t('Records')}</TableHead>
                    <TableHead>{t('Shard Size / Limit')}</TableHead>
                    <TableHead>{t('Last Write')}</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {props.activeBuffers.map((buf) => {
                    const pct =
                      buf.max_file_size_bytes > 0
                        ? Math.min(
                            100,
                            (buf.size_bytes / buf.max_file_size_bytes) * 100
                          )
                        : 0
                    return (
                      <TableRow key={`${buf.date}-${buf.model}-${buf.filename}`}>
                        <TableCell className='font-mono text-xs whitespace-nowrap'>
                          {buf.date}
                        </TableCell>
                        <TableCell>
                          <Badge variant='outline' className='font-mono text-xs'>
                            {buf.model}
                          </Badge>
                        </TableCell>
                        <TableCell className='max-w-[360px]'>
                          <div className='flex items-center gap-1'>
                            <span className='truncate font-mono text-xs font-medium'>
                              {buf.filename}
                            </span>
                            <CopyButton
                              value={buf.s3_uri}
                              size='icon'
                              variant='ghost'
                              aria-label={t('Copy target S3 URI')}
                            />
                          </div>
                          <div className='text-muted-foreground truncate font-mono text-[11px]'>
                            {buf.s3_uri}
                          </div>
                        </TableCell>
                        <TableCell className='text-end font-mono text-xs'>
                          {formatNumber(buf.record_count, locale)}
                        </TableCell>
                        <TableCell className='min-w-[180px]'>
                          <div className='space-y-1'>
                            <div className='flex items-center justify-between text-xs'>
                              <span className='font-mono'>
                                {formatRawDataBytes(buf.size_bytes, locale)}
                              </span>
                              <span className='text-muted-foreground font-mono text-[11px]'>
                                /{' '}
                                {formatRawDataBytes(
                                  buf.max_file_size_bytes,
                                  locale
                                )}
                              </span>
                            </div>
                            <Progress value={pct} className='h-1.5' />
                          </div>
                        </TableCell>
                        <TableCell className='text-muted-foreground font-mono text-xs whitespace-nowrap'>
                          {formatRawDataTimestamp(buf.last_write_at)}
                        </TableCell>
                      </TableRow>
                    )
                  })}
                </TableBody>
              </Table>
            </div>
          )}
        </TabsContent>

        <TabsContent value='history'>
          {props.uploadHistory.length === 0 ? (
            <EmptyState
              title={t('No rollover or upload records yet')}
              description={t(
                'Sealed JSONL shards from size rollover, midnight rollover, or manual flush appear here.'
              )}
            />
          ) : (
            <div className='overflow-x-auto rounded-md border'>
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>{t('Sealed At')}</TableHead>
                    <TableHead>{t('Model')}</TableHead>
                    <TableHead>{t('Target S3 Path')}</TableHead>
                    <TableHead className='text-end'>{t('Records')}</TableHead>
                    <TableHead className='text-end'>{t('Size')}</TableHead>
                    <TableHead>{t('Status')}</TableHead>
                    <TableHead className='text-end'>{t('Actions')}</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {props.uploadHistory.map((item) => {
                    const meta = getUploadStatusMeta(item.status)
                    const canRetry =
                      item.local_exists &&
                      (item.status === 'failed' ||
                        item.status === 'staged' ||
                        item.status === 'dry_run')
                    return (
                      <TableRow key={item.id}>
                        <TableCell className='text-muted-foreground font-mono text-xs whitespace-nowrap'>
                          {formatRawDataTimestamp(item.sealed_at)}
                        </TableCell>
                        <TableCell>
                          <Badge variant='outline' className='font-mono text-xs'>
                            {item.model}
                          </Badge>
                        </TableCell>
                        <TableCell className='max-w-[380px]'>
                          <div className='flex items-center gap-1'>
                            <span className='truncate font-mono text-xs'>
                              {item.s3_uri}
                            </span>
                            <CopyButton
                              value={item.s3_uri}
                              size='icon'
                              variant='ghost'
                              aria-label={t('Copy S3 URI')}
                            />
                          </div>
                          {item.error && (
                            <p className='text-destructive truncate text-[11px]'>
                              {item.error}
                            </p>
                          )}
                          {item.etag && (
                            <p className='text-muted-foreground truncate font-mono text-[11px]'>
                              ETag: {item.etag}
                              {item.parts && item.parts > 1
                                ? ` (${item.parts} parts)`
                                : ''}
                            </p>
                          )}
                        </TableCell>
                        <TableCell className='text-end font-mono text-xs'>
                          {formatNumber(item.record_count, locale)}
                        </TableCell>
                        <TableCell className='text-end font-mono text-xs whitespace-nowrap'>
                          {formatRawDataBytes(item.size_bytes, locale)}
                        </TableCell>
                        <TableCell>
                          <StatusBadge
                            variant={meta.variant}
                            label={t(meta.labelKey)}
                            copyable={false}
                            showDot
                          />
                        </TableCell>
                        <TableCell className='text-end'>
                          {canRetry ? (
                            <Button
                              type='button'
                              variant='outline'
                              size='sm'
                              disabled={props.retryingId === item.id}
                              onClick={() =>
                                props.onRetryUpload(item.id, props.dryRunActive)
                              }
                            >
                              <RotateCw
                                className='size-3.5'
                                aria-hidden='true'
                              />
                              {props.dryRunActive
                                ? t('Dry-Run Retry')
                                : t('Retry Upload')}
                            </Button>
                          ) : (
                            <span className='text-muted-foreground text-xs'>
                              -
                            </span>
                          )}
                        </TableCell>
                      </TableRow>
                    )
                  })}
                </TableBody>
              </Table>
            </div>
          )}
        </TabsContent>
      </Tabs>
    </TitledCard>
  )
}
