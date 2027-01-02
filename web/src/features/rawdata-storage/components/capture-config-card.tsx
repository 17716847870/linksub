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
import { SlidersHorizontal } from 'lucide-react'
import { useTranslation } from 'react-i18next'

import { TagInput } from '@/components/tag-input'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select'
import { Switch } from '@/components/ui/switch'
import { TitledCard } from '@/components/ui/titled-card'

import type { RawDataConfigUpdatePayload, RawDataStorageMode } from '../types'

interface CaptureConfigCardProps {
  form: RawDataConfigUpdatePayload
  onChange: (patch: Partial<RawDataConfigUpdatePayload>) => void
}

const COMMON_TIMEZONES = [
  'Asia/Shanghai',
  'UTC',
  'Asia/Singapore',
  'Asia/Tokyo',
  'America/New_York',
  'America/Los_Angeles',
  'Europe/London',
]

export function CaptureConfigCard(props: CaptureConfigCardProps) {
  const { t } = useTranslation()

  const parseNonNegativeInt = (raw: string): number => {
    const parsed = Number.parseInt(raw, 10)
    if (Number.isNaN(parsed) || parsed < 0) return 0
    return parsed
  }

  const parsePositiveFloat = (raw: string, fallback: number): number => {
    const parsed = Number.parseFloat(raw)
    if (Number.isNaN(parsed) || parsed <= 0) return fallback
    return parsed
  }

  return (
    <TitledCard
      title={t('Capture & JSONL Rolling Policy')}
      description={t(
        'Control which upstream calls are captured, how JSONL files roll by size and date, and local staging retention.'
      )}
      icon={<SlidersHorizontal className='size-4' aria-hidden='true' />}
      disableHoverEffect
    >
      <div className='space-y-4'>
        <div className='grid grid-cols-1 gap-3 sm:grid-cols-2'>
          <div className='flex items-center justify-between gap-3 rounded-lg border px-3 py-2.5'>
            <div className='space-y-0.5'>
              <Label htmlFor='rawdata-enabled' className='text-sm font-medium'>
                {t('Enable Rawdata Capture')}
              </Label>
              <p className='text-muted-foreground text-xs'>
                {t('Capture unmodified upstream request and response payloads')}
              </p>
            </div>
            <Switch
              id='rawdata-enabled'
              checked={props.form.enabled}
              onCheckedChange={(checked) =>
                props.onChange({ enabled: checked })
              }
            />
          </div>

          <div className='flex items-center justify-between gap-3 rounded-lg border px-3 py-2.5'>
            <div className='space-y-0.5'>
              <Label
                htmlFor='rawdata-delete-local'
                className='text-sm font-medium'
              >
                {t('Delete Local After S3 Upload')}
              </Label>
              <p className='text-muted-foreground text-xs'>
                {t('Remove local JSONL shard after verified S3 upload')}
              </p>
            </div>
            <Switch
              id='rawdata-delete-local'
              checked={props.form.delete_local_after_upload}
              onCheckedChange={(checked) =>
                props.onChange({ delete_local_after_upload: checked })
              }
            />
          </div>
        </div>

        <div className='grid grid-cols-1 gap-4 sm:grid-cols-3'>
          <div className='space-y-1.5'>
            <Label htmlFor='rawdata-storage-mode'>{t('Storage Mode')}</Label>
            <NativeSelect
              id='rawdata-storage-mode'
              value={props.form.storage_mode}
              onChange={(e) =>
                props.onChange({
                  storage_mode: e.target.value as RawDataStorageMode,
                })
              }
            >
              <NativeSelectOption value='jsonl'>
                {t('Rolling JSONL (Recommended for S3)')}
              </NativeSelectOption>
              <NativeSelectOption value='json'>
                {t('Individual JSON Files (Legacy)')}
              </NativeSelectOption>
            </NativeSelect>
          </div>

          <div className='space-y-1.5'>
            <Label htmlFor='rawdata-max-gb'>
              {t('Rolling Shard Size (GB)')}
            </Label>
            <Input
              id='rawdata-max-gb'
              type='number'
              min={0.1}
              step={0.5}
              value={props.form.max_file_size_gb}
              onChange={(e) =>
                props.onChange({
                  max_file_size_gb: parsePositiveFloat(e.target.value, 10),
                })
              }
            />
          </div>

          <div className='space-y-1.5'>
            <Label htmlFor='rawdata-timezone'>{t('Rollover Timezone')}</Label>
            <NativeSelect
              id='rawdata-timezone'
              value={props.form.timezone}
              onChange={(e) => props.onChange({ timezone: e.target.value })}
            >
              {COMMON_TIMEZONES.map((tz) => (
                <NativeSelectOption key={tz} value={tz}>
                  {tz}
                </NativeSelectOption>
              ))}
            </NativeSelect>
          </div>
        </div>

        <div className='space-y-1.5'>
          <Label>{t('Target Models')}</Label>
          <TagInput
            value={props.form.models}
            onChange={(models) => props.onChange({ models })}
            placeholder={t('Type model name and press Enter...')}
          />
          <p className='text-muted-foreground text-xs'>
            {t(
              'Only requests matching these model families are captured. Leave empty to use the built-in default model set.'
            )}
          </p>
        </div>

        <div className='grid grid-cols-1 gap-3 sm:grid-cols-3'>
          <div className='flex items-center justify-between gap-2 rounded-lg border px-3 py-2'>
            <Label
              htmlFor='rawdata-stream-only'
              className='text-xs font-medium'
            >
              {t('Stream Conversations Only')}
            </Label>
            <Switch
              id='rawdata-stream-only'
              checked={!props.form.include_non_stream}
              onCheckedChange={(checked) =>
                props.onChange({ include_non_stream: !checked })
              }
            />
          </div>

          <div className='flex items-center justify-between gap-2 rounded-lg border px-3 py-2'>
            <Label
              htmlFor='rawdata-exclude-probes'
              className='text-xs font-medium'
            >
              {t('Filter Health Probes')}
            </Label>
            <Switch
              id='rawdata-exclude-probes'
              checked={!props.form.include_probes}
              onCheckedChange={(checked) =>
                props.onChange({ include_probes: !checked })
              }
            />
          </div>

          <div className='flex items-center justify-between gap-2 rounded-lg border px-3 py-2'>
            <Label
              htmlFor='rawdata-include-errors'
              className='text-xs font-medium'
            >
              {t('Include Error Responses')}
            </Label>
            <Switch
              id='rawdata-include-errors'
              checked={props.form.include_errors}
              onCheckedChange={(checked) =>
                props.onChange({ include_errors: checked })
              }
            />
          </div>
        </div>

        <div className='grid grid-cols-1 gap-4 sm:grid-cols-4'>
          <div className='space-y-1.5'>
            <Label htmlFor='rawdata-max-files'>
              {t('Total Cap (0 = Unlimited)')}
            </Label>
            <Input
              id='rawdata-max-files'
              type='number'
              min={0}
              value={props.form.max_files}
              onChange={(e) =>
                props.onChange({ max_files: parseNonNegativeInt(e.target.value) })
              }
            />
          </div>

          <div className='space-y-1.5'>
            <Label htmlFor='rawdata-max-per-model'>
              {t('Per-Model Cap (0 = Unlimited)')}
            </Label>
            <Input
              id='rawdata-max-per-model'
              type='number'
              min={0}
              value={props.form.max_per_model}
              onChange={(e) =>
                props.onChange({
                  max_per_model: parseNonNegativeInt(e.target.value),
                })
              }
            />
          </div>

          <div className='space-y-1.5'>
            <Label htmlFor='rawdata-max-per-session'>
              {t('Per-Session Cap (0 = Unlimited)')}
            </Label>
            <Input
              id='rawdata-max-per-session'
              type='number'
              min={0}
              value={props.form.max_per_session}
              onChange={(e) =>
                props.onChange({
                  max_per_session: parseNonNegativeInt(e.target.value),
                })
              }
            />
          </div>

          <div className='space-y-1.5'>
            <Label htmlFor='rawdata-local-dir'>
              {t('Local Staging Directory')}
            </Label>
            <Input
              id='rawdata-local-dir'
              value={props.form.dir}
              onChange={(e) => props.onChange({ dir: e.target.value })}
              className='font-mono'
              placeholder='/data/upstream_rawdata'
            />
          </div>
        </div>
      </div>
    </TitledCard>
  )
}
