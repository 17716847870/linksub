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
  CheckCircle2,
  CloudUpload,
  FlaskConical,
  ShieldCheck,
  XCircle,
} from 'lucide-react'
import { useTranslation } from 'react-i18next'

import { PasswordInput } from '@/components/password-input'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Switch } from '@/components/ui/switch'
import { TitledCard } from '@/components/ui/titled-card'

import type {
  RawDataConfigUpdatePayload,
  RawDataS3TestResult,
} from '../types'

interface S3ConfigCardProps {
  form: RawDataConfigUpdatePayload
  hasSecretAccessKey: boolean
  hasSessionToken: boolean
  isTesting: boolean
  testResult: RawDataS3TestResult | null
  onChange: (patch: Partial<RawDataConfigUpdatePayload>) => void
  onTestConnection: () => void
}

export function S3ConfigCard(props: S3ConfigCardProps) {
  const { t } = useTranslation()

  return (
    <TitledCard
      title={t('Amazon S3 Rolling Upload')}
      description={t(
        'Configure S3 bucket credentials and multipart rolling upload behavior. Secret keys are never returned after saving.'
      )}
      icon={<CloudUpload className='size-4' aria-hidden='true' />}
      action={
        <Button
          type='button'
          variant='outline'
          size='sm'
          disabled={props.isTesting}
          onClick={props.onTestConnection}
        >
          <ShieldCheck className='size-4' aria-hidden='true' />
          {props.isTesting
            ? t('Checking Bucket...')
            : t('Test Connection (Read-Only)')}
        </Button>
      }
      disableHoverEffect
    >
      <div className='space-y-4'>
        <div className='grid grid-cols-1 gap-3 sm:grid-cols-2'>
          <div className='flex items-center justify-between gap-3 rounded-lg border px-3 py-2.5'>
            <div className='space-y-0.5'>
              <Label htmlFor='rawdata-s3-enabled' className='text-sm font-medium'>
                {t('Enable S3 Auto-Upload')}
              </Label>
              <p className='text-muted-foreground text-xs'>
                {t('Automatically upload sealed JSONL shards to S3')}
              </p>
            </div>
            <Switch
              id='rawdata-s3-enabled'
              checked={props.form.s3_enabled}
              onCheckedChange={(checked) =>
                props.onChange({ s3_enabled: checked })
              }
            />
          </div>

          <div className='flex items-center justify-between gap-3 rounded-lg border px-3 py-2.5'>
            <div className='space-y-0.5'>
              <div className='flex items-center gap-1.5'>
                <Label
                  htmlFor='rawdata-s3-dry-run'
                  className='text-sm font-medium'
                >
                  {t('Dry-Run Mode')}
                </Label>
                <Badge variant='outline' className='gap-1 text-[11px]'>
                  <FlaskConical className='size-3' aria-hidden='true' />
                  {t('Safe Test')}
                </Badge>
              </div>
              <p className='text-muted-foreground text-xs'>
                {t('Simulate rolling paths locally without uploading any data')}
              </p>
            </div>
            <Switch
              id='rawdata-s3-dry-run'
              checked={props.form.s3_dry_run}
              onCheckedChange={(checked) =>
                props.onChange({ s3_dry_run: checked })
              }
            />
          </div>
        </div>

        <div className='grid grid-cols-1 gap-4 sm:grid-cols-2'>
          <div className='space-y-1.5'>
            <Label htmlFor='rawdata-s3-provider'>{t('Storage Provider')}</Label>
            <Input
              id='rawdata-s3-provider'
              value={props.form.s3_provider}
              onChange={(e) => props.onChange({ s3_provider: e.target.value })}
              placeholder='Amazon Web Services / Amazon S3'
            />
          </div>

          <div className='space-y-1.5'>
            <Label htmlFor='rawdata-s3-bucket'>{t('Bucket Name')}</Label>
            <Input
              id='rawdata-s3-bucket'
              value={props.form.s3_bucket}
              onChange={(e) => props.onChange({ s3_bucket: e.target.value })}
              placeholder='incoming-xuzong-53-20270102'
              className='font-mono'
            />
          </div>

          <div className='space-y-1.5'>
            <Label htmlFor='rawdata-s3-region'>{t('Region')}</Label>
            <Input
              id='rawdata-s3-region'
              value={props.form.s3_region}
              onChange={(e) => props.onChange({ s3_region: e.target.value })}
              placeholder='ap-southeast-1'
              className='font-mono'
            />
          </div>

          <div className='space-y-1.5'>
            <Label htmlFor='rawdata-s3-endpoint'>{t('Endpoint URL')}</Label>
            <Input
              id='rawdata-s3-endpoint'
              value={props.form.s3_endpoint}
              onChange={(e) => props.onChange({ s3_endpoint: e.target.value })}
              placeholder='https://s3.ap-southeast-1.amazonaws.com'
              className='font-mono'
            />
          </div>

          <div className='space-y-1.5'>
            <Label htmlFor='rawdata-s3-prefix'>
              {t('Path Prefix (Optional)')}
            </Label>
            <Input
              id='rawdata-s3-prefix'
              value={props.form.s3_prefix}
              onChange={(e) => props.onChange({ s3_prefix: e.target.value })}
              placeholder={t('Leave empty to upload directly under bucket root')}
              className='font-mono'
            />
          </div>

          <div className='space-y-1.5'>
            <Label htmlFor='rawdata-s3-ak'>{t('Access Key ID (AK)')}</Label>
            <Input
              id='rawdata-s3-ak'
              value={props.form.s3_access_key_id}
              onChange={(e) =>
                props.onChange({ s3_access_key_id: e.target.value })
              }
              placeholder='AKIA...'
              className='font-mono'
              autoComplete='off'
            />
          </div>

          <div className='space-y-1.5'>
            <div className='flex items-center justify-between gap-2'>
              <Label htmlFor='rawdata-s3-sk'>
                {t('Secret Access Key (SK)')}
              </Label>
              {props.hasSecretAccessKey && !props.form.clear_secret_access_key && (
                <Badge variant='secondary' className='text-[11px]'>
                  {t('Configured')}
                </Badge>
              )}
            </div>
            <PasswordInput
              id='rawdata-s3-sk'
              value={props.form.s3_secret_access_key}
              onChange={(e) =>
                props.onChange({
                  s3_secret_access_key: e.target.value,
                  clear_secret_access_key: false,
                })
              }
              placeholder={
                props.hasSecretAccessKey
                  ? t('Leave blank to keep existing secret key')
                  : t('Enter Secret Access Key')
              }
              className='font-mono'
              autoComplete='new-password'
            />
          </div>

          <div className='space-y-1.5'>
            <div className='flex items-center justify-between gap-2'>
              <Label htmlFor='rawdata-s3-token'>
                {t('Session Token (Optional)')}
              </Label>
              {props.hasSessionToken && !props.form.clear_session_token && (
                <Badge variant='secondary' className='text-[11px]'>
                  {t('Configured')}
                </Badge>
              )}
            </div>
            <PasswordInput
              id='rawdata-s3-token'
              value={props.form.s3_session_token}
              onChange={(e) =>
                props.onChange({
                  s3_session_token: e.target.value,
                  clear_session_token: false,
                })
              }
              placeholder={t('Leave empty if not required')}
              className='font-mono'
              autoComplete='new-password'
            />
          </div>
        </div>

        <p className='text-muted-foreground text-xs'>
          {t(
            'Connection test executes a read-only HeadBucket check and never uploads or modifies objects in S3.'
          )}
        </p>

        {props.testResult && (
          <Alert
            variant={props.testResult.reachable ? 'default' : 'destructive'}
          >
            {props.testResult.reachable ? (
              <CheckCircle2 className='size-4' aria-hidden='true' />
            ) : (
              <XCircle className='size-4' aria-hidden='true' />
            )}
            <AlertTitle>
              {props.testResult.reachable
                ? t('S3 Bucket Reachable (Read-Only Check)')
                : t('S3 Connection Check Failed')}
            </AlertTitle>
            <AlertDescription className='space-y-1 text-xs'>
              <p>
                {props.testResult.message} ({props.testResult.latency_ms} ms)
              </p>
              {props.testResult.sample_s3_uri && (
                <p className='font-mono break-all'>
                  {t('Target Path')}: {props.testResult.sample_s3_uri}
                </p>
              )}
            </AlertDescription>
          </Alert>
        )}
      </div>
    </TitledCard>
  )
}
