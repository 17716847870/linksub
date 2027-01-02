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
  ArrowRight,
  CalendarDays,
  Database,
  FileJson2,
  Folder,
  Server,
} from 'lucide-react'
import { useTranslation } from 'react-i18next'

import { CopyButton } from '@/components/copy-button'
import { Badge } from '@/components/ui/badge'
import { TitledCard } from '@/components/ui/titled-card'
import dayjs from '@/lib/dayjs'

import { buildPreviewS3URI } from '../lib/format'

interface StorageStructurePreviewProps {
  bucket: string
  prefix: string
  models: string[]
  maxFileSizeGB: number
  timezone: string
}

export function StorageStructurePreview(props: StorageStructurePreviewProps) {
  const { t } = useTranslation()
  const today = dayjs().format('YYYY-MM-DD')
  const displayBucket = props.bucket.trim() || 'incoming-xuzong-53-20270102'
  const cleanPrefix = props.prefix.trim().replaceAll(/^\/+|\/+$/g, '')
  const previewModels =
    props.models.length > 0
      ? props.models.slice(0, 2)
      : ['gpt-6-astra', 'gpt-6.3-astra']
  const primaryModel = previewModels[0] || 'gpt-6-astra'
  const secondaryModel = previewModels[1]
  const sampleURI = buildPreviewS3URI(
    displayBucket,
    cleanPrefix,
    today,
    primaryModel,
    '091530'
  )

  return (
    <TitledCard
      title={t('JSONL Storage Structure')}
      description={t(
        'Daily same-model JSON records are appended into JSONL shards and rolled to S3 at the configured size threshold.'
      )}
      icon={<Database className='size-4' aria-hidden='true' />}
      disableHoverEffect
    >
      <div className='space-y-4'>
        <div className='bg-muted/50 flex flex-wrap items-center gap-2 rounded-lg border px-3.5 py-2.5 text-xs sm:text-sm'>
          <span className='text-primary inline-flex items-center gap-1.5 font-medium'>
            <Server className='size-3.5' aria-hidden='true' />
            {t('Server Side')}
          </span>
          <span className='text-muted-foreground'>|</span>
          <span>{t('Group daily JSON by model')}</span>
          <ArrowRight
            className='text-muted-foreground size-3.5'
            aria-hidden='true'
          />
          <span>{t('Append one JSON object per line (.jsonl)')}</span>
          <ArrowRight
            className='text-muted-foreground size-3.5'
            aria-hidden='true'
          />
          <span className='font-medium'>
            {t('Roll and upload every {{gb}} GB', {
              gb: props.maxFileSizeGB || 10,
            })}
          </span>
          <Badge variant='secondary' className='ms-auto font-mono text-[11px]'>
            {props.timezone || 'Asia/Shanghai'}
          </Badge>
        </div>

        <div className='grid grid-cols-1 gap-3 md:grid-cols-4'>
          <div className='space-y-1.5'>
            <div className='text-muted-foreground text-xs font-medium'>
              {t('S3 Bucket')}
            </div>
            <div className='bg-primary text-primary-foreground flex items-center gap-2 rounded-md px-3 py-2 font-mono text-xs font-medium shadow-xs'>
              <Database className='size-3.5 shrink-0' aria-hidden='true' />
              <span className='truncate'>{displayBucket}</span>
            </div>
            {cleanPrefix && (
              <div className='text-muted-foreground truncate font-mono text-[11px]'>
                /{cleanPrefix}
              </div>
            )}
          </div>

          <div className='space-y-1.5'>
            <div className='text-muted-foreground text-xs font-medium'>
              {t('Upload Date Folder')}
            </div>
            <div className='bg-card flex items-center gap-2 rounded-md border px-3 py-2 font-mono text-xs'>
              <CalendarDays
                className='text-muted-foreground size-3.5 shrink-0'
                aria-hidden='true'
              />
              <span>{today}</span>
            </div>
          </div>

          <div className='space-y-1.5'>
            <div className='text-muted-foreground text-xs font-medium'>
              {t('Model Folder')}
            </div>
            <div className='space-y-2'>
              <div className='bg-card flex items-center gap-2 rounded-md border px-3 py-2 font-mono text-xs'>
                <Folder
                  className='text-muted-foreground size-3.5 shrink-0'
                  aria-hidden='true'
                />
                <span className='truncate'>{primaryModel}</span>
              </div>
              {secondaryModel && (
                <div className='bg-card flex items-center gap-2 rounded-md border px-3 py-2 font-mono text-xs'>
                  <Folder
                    className='text-muted-foreground size-3.5 shrink-0'
                    aria-hidden='true'
                  />
                  <span className='truncate'>{secondaryModel}</span>
                </div>
              )}
            </div>
          </div>

          <div className='space-y-1.5'>
            <div className='text-muted-foreground text-xs font-medium'>
              {t('JSONL Shard Files (with timestamp)')}
            </div>
            <div className='space-y-2'>
              <div className='bg-card flex items-center gap-2 rounded-md border px-3 py-2 font-mono text-xs'>
                <FileJson2
                  className='text-muted-foreground size-3.5 shrink-0'
                  aria-hidden='true'
                />
                <span className='truncate'>
                  {primaryModel}-{today}-091530.jsonl
                </span>
              </div>
              <div className='bg-card flex items-center gap-2 rounded-md border px-3 py-2 font-mono text-xs'>
                <FileJson2
                  className='text-muted-foreground size-3.5 shrink-0'
                  aria-hidden='true'
                />
                <span className='truncate'>
                  {primaryModel}-{today}-142810.jsonl
                </span>
              </div>
              {secondaryModel && (
                <div className='bg-card flex items-center gap-2 rounded-md border px-3 py-2 font-mono text-xs'>
                  <FileJson2
                    className='text-muted-foreground size-3.5 shrink-0'
                    aria-hidden='true'
                  />
                  <span className='truncate'>
                    {secondaryModel}-{today}-103000.jsonl
                  </span>
                </div>
              )}
            </div>
          </div>
        </div>

        <div className='bg-muted/40 flex items-center justify-between gap-2 rounded-md border px-3 py-2'>
          <div className='min-w-0 flex-1'>
            <span className='text-muted-foreground me-2 text-xs'>
              {t('Object Path Example')}
            </span>
            <code className='text-foreground break-all font-mono text-xs'>
              {sampleURI}
            </code>
          </div>
          <CopyButton
            value={sampleURI}
            size='icon'
            variant='ghost'
            aria-label={t('Copy S3 path example')}
          />
        </div>
      </div>
    </TitledCard>
  )
}
