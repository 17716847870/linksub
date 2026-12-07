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
import { Download, Globe, ImagePlus, RotateCcw, Star } from 'lucide-react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'

import { CopyButton } from '@/components/copy-button'
import { Dialog } from '@/components/dialog'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { toIntlLocale } from '@/i18n/languages'
import { cn } from '@/lib/utils'

import { STUDIO_RETENTION_SECONDS } from '../constants'
import type { StudioItem } from '../types'
import { StudioVideoPlayer } from './studio-video-player'

type StudioPreviewDialogProps = {
  item: StudioItem | null
  onOpenChange: (open: boolean) => void
  onToggleFavorite: (item: StudioItem) => void
  onToggleShareToPlaza: (item: StudioItem) => void
  onReusePrompt: (item: StudioItem) => void
  onUseAsReference: (url: string, label: string) => void
}

export function StudioPreviewDialog(props: StudioPreviewDialogProps) {
  const { t, i18n } = useTranslation()
  const [selectedIndex, setSelectedIndex] = useState(0)
  const item = props.item
  const mediaList = item?.media ?? []
  const activeIndex =
    selectedIndex < mediaList.length ? selectedIndex : Math.max(0, 0)
  const activeMedia = mediaList[activeIndex]
  const locale = toIntlLocale(i18n.resolvedLanguage || i18n.language)

  const handleOpenChange = (open: boolean) => {
    if (!open) setSelectedIndex(0)
    props.onOpenChange(open)
  }

  const createdLabel = item
    ? new Date(item.created_at * 1000).toLocaleString(locale)
    : ''
  const expiresAt = item
    ? (item.expires_at ?? item.created_at + STUDIO_RETENTION_SECONDS)
    : 0
  const expiresLabel = item
    ? `${t('Auto-deletes on')} ${new Date(expiresAt * 1000).toLocaleString(locale)}`
    : ''
  const dialogDescription = item ? `${createdLabel} · ${expiresLabel}` : ''

  return (
    <Dialog
      open={item !== null}
      onOpenChange={handleOpenChange}
      title={item ? item.model : ''}
      description={dialogDescription}
      contentClassName='sm:max-w-4xl'
      footer={
        item ? (
          <div className='flex w-full flex-wrap items-center justify-between gap-2'>
            <div className='flex flex-wrap items-center gap-2'>
              <Button
                type='button'
                variant='outline'
                size='sm'
                onClick={() => props.onToggleFavorite(item)}
              >
                <Star
                  className={cn(
                    'size-4',
                    item.favorite && 'fill-amber-400 text-amber-400'
                  )}
                  aria-hidden='true'
                />
                <span>{item.favorite ? t('Favorited') : t('Favorite')}</span>
              </Button>
              {item.kind === 'video' &&
                item.status === 'succeeded' &&
                Boolean(item.task_id) && (
                  <Button
                    type='button'
                    variant={item.shared_to_plaza ? 'secondary' : 'outline'}
                    size='sm'
                    aria-pressed={Boolean(item.shared_to_plaza)}
                    onClick={() => props.onToggleShareToPlaza(item)}
                  >
                    <Globe
                      className={cn(
                        'size-4',
                        item.shared_to_plaza && 'text-primary'
                      )}
                      aria-hidden='true'
                    />
                    <span>
                      {item.shared_to_plaza
                        ? t('Unshare from Video Plaza')
                        : t('Share to Video Plaza')}
                    </span>
                  </Button>
                )}
              <Button
                type='button'
                variant='outline'
                size='sm'
                onClick={() => {
                  props.onReusePrompt(item)
                  handleOpenChange(false)
                }}
              >
                <RotateCcw className='size-4' aria-hidden='true' />
                <span>{t('Reuse prompt')}</span>
              </Button>
              {activeMedia?.kind === 'image' && activeMedia.url && (
                <Button
                  type='button'
                  variant='outline'
                  size='sm'
                  onClick={() => {
                    if (activeMedia.url) {
                      props.onUseAsReference(
                        activeMedia.url,
                        `${item.model}-${activeIndex + 1}.png`
                      )
                      handleOpenChange(false)
                    }
                  }}
                >
                  <ImagePlus className='size-4' aria-hidden='true' />
                  <span>{t('Use as reference')}</span>
                </Button>
              )}
            </div>
            <div className='flex items-center gap-2'>
              {activeMedia?.url && (
                <Button
                  size='sm'
                  nativeButton={false}
                  render={
                    <a
                      href={activeMedia.url}
                      download={`${item.model}-${item.id}.${activeMedia.kind === 'video' ? 'mp4' : 'png'}`}
                      target='_blank'
                      rel='noreferrer'
                    />
                  }
                >
                  <Download className='size-4' aria-hidden='true' />
                  <span>{t('Download')}</span>
                </Button>
              )}
            </div>
          </div>
        ) : undefined
      }
    >
      {item && (
        <div className='space-y-4'>
          <div className='bg-muted/40 flex max-h-[60vh] items-center justify-center overflow-hidden rounded-lg border'>
            {activeMedia?.url && activeMedia.kind === 'video' && (
              <StudioVideoPlayer
                key={activeMedia.url}
                src={activeMedia.url}
                preload='auto'
                width={1280}
                height={720}
                className='max-h-[58vh] w-full object-contain'
              />
            )}
            {activeMedia?.url && activeMedia.kind === 'image' && (
              <img
                src={activeMedia.url}
                alt={item.prompt || item.model}
                className='max-h-[58vh] w-full object-contain'
              />
            )}
            {!activeMedia?.url && (
              <p className='text-muted-foreground py-12 text-sm'>
                {t('Media preview is unavailable.')}
              </p>
            )}
          </div>

          {mediaList.length > 1 && (
            <div className='flex flex-wrap gap-2'>
              {mediaList.map((asset, idx) => (
                <button
                  key={asset.url ?? idx}
                  type='button'
                  onClick={() => setSelectedIndex(idx)}
                  className={cn(
                    'overflow-hidden rounded-md border-2 transition-colors',
                    idx === activeIndex
                      ? 'border-primary'
                      : 'border-transparent opacity-70 hover:opacity-100'
                  )}
                  aria-label={`${t('Preview')} ${idx + 1}`}
                >
                  {asset.url && (
                    <img
                      src={asset.url}
                      alt={`${item.model} ${idx + 1}`}
                      className='size-14 object-cover'
                    />
                  )}
                </button>
              ))}
            </div>
          )}

          <div className='bg-muted/30 space-y-2 rounded-lg border p-3'>
            <div className='flex items-center justify-between gap-2'>
              <span className='text-muted-foreground text-xs font-medium'>
                {t('Prompt')}
              </span>
              <CopyButton value={item.prompt} size='sm' />
            </div>
            <p className='text-sm whitespace-pre-wrap'>{item.prompt}</p>
            <div className='flex flex-wrap gap-1.5 pt-1'>
              <Badge variant='secondary'>{item.model}</Badge>
              {item.vendor && <Badge variant='outline'>{item.vendor}</Badge>}
              {item.token_name && (
                <Badge variant='outline'>{item.token_name}</Badge>
              )}
              {Object.entries(item.params ?? {}).map(([key, value]) => {
                if (value === undefined || value === null || value === '') {
                  return null
                }
                if (typeof value === 'object') return null
                return (
                  <Badge key={key} variant='outline' className='font-mono'>
                    {key}: {String(value)}
                  </Badge>
                )
              })}
            </div>
          </div>
        </div>
      )}
    </Dialog>
  )
}
