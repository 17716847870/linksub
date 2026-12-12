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
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import {
  Clapperboard,
  Clock,
  Compass,
  Download,
  Expand,
  EyeOff,
  Film,
  Loader2,
  RefreshCw,
  Search,
  Sparkles,
  User,
} from 'lucide-react'
import { type ReactNode, useDeferredValue, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { ConfirmDialog } from '@/components/confirm-dialog'
import { CopyButton } from '@/components/copy-button'
import { Dialog } from '@/components/dialog'
import { EmptyState } from '@/components/empty-state'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import {
  getStudioPlazaVideos,
  unshareStudioPlazaVideo,
} from '@/features/studio/api'
import { StudioVideoPlayer } from '@/features/studio/components/studio-video-player'
import {
  STUDIO_RETENTION_DAYS,
  STUDIO_RETENTION_SECONDS,
} from '@/features/studio/constants'
import { pauseActiveStudioVideo } from '@/features/studio/lib/video-playback'
import type { StudioPlazaItem } from '@/features/studio/types'
import { toIntlLocale } from '@/i18n/languages'
import { handleServerError } from '@/lib/handle-server-error'
import { cn } from '@/lib/utils'

const PAGE_SIZE = 24

function formatPlazaRetention(
  item: StudioPlazaItem,
  t: (key: string, options?: Record<string, unknown>) => string
): { label: string; urgent: boolean } {
  const expiresAt =
    item.expires_at ?? item.created_at + STUDIO_RETENTION_SECONDS
  const remainingSec = expiresAt - Math.floor(Date.now() / 1000)
  if (remainingSec <= 3600) {
    return { label: t('Expiring soon'), urgent: true }
  }
  if (remainingSec < 86400) {
    const hours = Math.max(1, Math.ceil(remainingSec / 3600))
    return {
      label: t('Expires in {{hours}}h', { hours }),
      urgent: true,
    }
  }
  const days = Math.max(1, Math.ceil(remainingSec / 86400))
  return {
    label: t('Expires in {{days}}d', { days }),
    urgent: days <= 1,
  }
}

export function VideoPlaza() {
  const { t, i18n } = useTranslation()
  const queryClient = useQueryClient()
  const locale = toIntlLocale(i18n.resolvedLanguage || i18n.language)

  const [mineOnly, setMineOnly] = useState(false)
  const [selectedModel, setSelectedModel] = useState('all')
  const [keyword, setKeyword] = useState('')
  const deferredKeyword = useDeferredValue(keyword)
  const [page, setPage] = useState(1)
  const [previewItem, setPreviewItem] = useState<StudioPlazaItem | null>(null)
  const [unsharingItem, setUnsharingItem] = useState<StudioPlazaItem | null>(
    null
  )
  const [isUnsharing, setIsUnsharing] = useState(false)

  const plazaQuery = useQuery({
    queryKey: ['studio-plaza', mineOnly, selectedModel, deferredKeyword, page],
    staleTime: 30_000,
    queryFn: () =>
      getStudioPlazaVideos({
        mine: mineOnly,
        model: selectedModel === 'all' ? undefined : selectedModel,
        keyword: deferredKeyword,
        page,
        pageSize: PAGE_SIZE,
      }),
  })

  const items = plazaQuery.data?.items ?? []
  const total = plazaQuery.data?.total ?? 0
  const availableModels = plazaQuery.data?.models ?? []
  const retentionDays = plazaQuery.data?.retention_days ?? STUDIO_RETENTION_DAYS
  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE))

  const modelItems = [
    { value: 'all', label: t('All models') },
    ...availableModels.map((modelName) => ({
      value: modelName,
      label: modelName,
    })),
  ]

  const hasFilters =
    mineOnly || selectedModel !== 'all' || keyword.trim().length > 0

  const handleUnshareConfirm = async () => {
    if (!unsharingItem) return
    setIsUnsharing(true)
    try {
      await unshareStudioPlazaVideo(unsharingItem.id)
      if (previewItem?.id === unsharingItem.id) {
        setPreviewItem(null)
      }
      setUnsharingItem(null)
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['studio-plaza'] }),
        queryClient.invalidateQueries({ queryKey: ['studio-items'] }),
      ])
      toast.success(t('Removed from Video Plaza'))
    } catch (error) {
      handleServerError(error, t('Failed to update Video Plaza sharing'))
    } finally {
      setIsUnsharing(false)
    }
  }

  let bodyContent: ReactNode
  if (plazaQuery.isLoading && items.length === 0) {
    bodyContent = (
      <div className='flex min-h-[280px] items-center justify-center'>
        <Loader2 className='text-muted-foreground size-6 animate-spin' />
      </div>
    )
  } else if (items.length === 0) {
    let emptyTitle = t('No shared videos yet')
    let emptyDescription = t(
      'Generate a video in Studio and choose "Share to Video Plaza" to showcase it here.'
    )
    if (hasFilters) {
      emptyTitle = t('No matching shared videos')
      emptyDescription = t(
        'Try clearing your search keyword or switching filters.'
      )
    }
    bodyContent = (
      <div className='mx-auto flex h-full max-w-2xl items-center justify-center'>
        <EmptyState
          icon={Compass}
          title={emptyTitle}
          description={emptyDescription}
          action={
            hasFilters ? (
              <Button
                type='button'
                size='sm'
                variant='outline'
                onClick={() => {
                  setMineOnly(false)
                  setSelectedModel('all')
                  setKeyword('')
                  setPage(1)
                }}
              >
                {t('Clear filters')}
              </Button>
            ) : (
              <Button
                size='sm'
                nativeButton={false}
                render={<Link to='/studio' />}
              >
                <Clapperboard className='size-4' aria-hidden='true' />
                <span>{t('Create in Studio')}</span>
              </Button>
            )
          }
        />
      </div>
    )
  } else {
    bodyContent = (
      <div className='mx-auto max-w-7xl space-y-4'>
        <div className='grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3'>
          {items.map((item, index) => {
            const retentionInfo = formatPlazaRetention(item, t)
            const sharedLabel = new Date(item.shared_at * 1000).toLocaleString(
              locale,
              {
                month: 'short',
                day: 'numeric',
                hour: '2-digit',
                minute: '2-digit',
              }
            )

            return (
              <article
                key={item.id}
                className='bg-card group flex flex-col overflow-hidden rounded-xl border shadow-xs transition-shadow hover:shadow-md'
              >
                <div className='bg-muted/40 relative aspect-video w-full overflow-hidden border-b'>
                  <StudioVideoPlayer
                    src={item.video_url}
                    lazy={index >= 3}
                    width={640}
                    height={360}
                    className='size-full object-cover'
                  />

                  <div className='pointer-events-none absolute top-2 left-2 flex items-center gap-1'>
                    <Badge
                      variant='secondary'
                      className='bg-background/85 max-w-44 gap-1 truncate backdrop-blur'
                    >
                      <Film className='size-3 shrink-0' aria-hidden='true' />
                      <span className='truncate'>{item.model}</span>
                    </Badge>
                  </div>

                  <div className='absolute top-2 right-2 flex items-center gap-1'>
                    <Button
                      type='button'
                      size='icon-xs'
                      variant='secondary'
                      className='bg-background/85 backdrop-blur'
                      aria-label={t('Preview')}
                      onClick={() => {
                        pauseActiveStudioVideo()
                        setPreviewItem(item)
                      }}
                    >
                      <Expand className='size-3' aria-hidden='true' />
                    </Button>
                  </div>
                </div>

                <div className='flex flex-1 flex-col justify-between gap-2.5 p-3'>
                  <p className='line-clamp-2 text-xs leading-relaxed'>
                    {item.prompt || t('Untitled prompt')}
                  </p>

                  <div className='flex items-center justify-between gap-2 text-[11px]'>
                    <div className='text-muted-foreground flex min-w-0 items-center gap-1.5'>
                      <User className='size-3 shrink-0' aria-hidden='true' />
                      <span className='truncate font-medium'>
                        {item.author_name}
                      </span>
                      <span className='shrink-0'>· {sharedLabel}</span>
                    </div>
                    <span
                      className={cn(
                        'shrink-0 tabular-nums',
                        retentionInfo.urgent
                          ? 'font-medium text-amber-600 dark:text-amber-400'
                          : 'text-muted-foreground'
                      )}
                    >
                      {retentionInfo.label}
                    </span>
                  </div>

                  <div className='flex items-center justify-between gap-2 border-t pt-2'>
                    <Button
                      size='xs'
                      variant='outline'
                      nativeButton={false}
                      render={
                        <Link
                          to='/studio'
                          search={{
                            kind: 'video',
                            prompt: item.prompt,
                            model: item.model,
                          }}
                        />
                      }
                    >
                      <Sparkles className='size-3' aria-hidden='true' />
                      <span>{t('Try in Studio')}</span>
                    </Button>

                    <div className='flex items-center gap-0.5'>
                      {item.prompt && (
                        <CopyButton
                          value={item.prompt}
                          size='icon'
                          className='size-6'
                          iconClassName='size-3'
                          variant='ghost'
                        />
                      )}
                      <Button
                        size='icon-xs'
                        variant='ghost'
                        aria-label={t('Download')}
                        title={t('Download')}
                        nativeButton={false}
                        render={
                          <a
                            href={item.video_url}
                            download={`${item.model}-${item.id}.mp4`}
                            target='_blank'
                            rel='noreferrer'
                          />
                        }
                      >
                        <Download className='size-3' aria-hidden='true' />
                      </Button>
                      {item.can_unshare && (
                        <Button
                          type='button'
                          size='icon-xs'
                          variant='ghost'
                          className='text-destructive hover:text-destructive'
                          aria-label={t('Unshare from Video Plaza')}
                          title={t('Unshare from Video Plaza')}
                          onClick={() => setUnsharingItem(item)}
                        >
                          <EyeOff className='size-3' aria-hidden='true' />
                        </Button>
                      )}
                    </div>
                  </div>
                </div>
              </article>
            )
          })}
        </div>

        {totalPages > 1 && (
          <div className='flex items-center justify-center gap-2 pt-2'>
            <Button
              type='button'
              size='sm'
              variant='outline'
              disabled={page <= 1}
              onClick={() => setPage(page - 1)}
            >
              {t('Previous')}
            </Button>
            <span className='text-muted-foreground text-xs tabular-nums'>
              {page} / {totalPages}
            </span>
            <Button
              type='button'
              size='sm'
              variant='outline'
              disabled={page >= totalPages}
              onClick={() => setPage(page + 1)}
            >
              {t('Next')}
            </Button>
          </div>
        )}
      </div>
    )
  }

  const previewDescription = previewItem
    ? `${previewItem.author_name} · ${new Date(previewItem.shared_at * 1000).toLocaleString(locale)} · ${t('Auto-deletes on')} ${new Date(previewItem.expires_at * 1000).toLocaleString(locale)}`
    : ''

  return (
    <div className='studio-workspace relative flex size-full min-h-0 flex-col overflow-hidden'>
      <header className='bg-background/95 supports-[backdrop-filter]:bg-background/80 flex flex-wrap items-center justify-between gap-3 border-b px-4 py-2.5 backdrop-blur'>
        <div className='flex items-center gap-2'>
          <Compass
            className='text-primary size-4 shrink-0'
            aria-hidden='true'
          />
          <h1 className='text-sm font-semibold'>{t('Video Plaza')}</h1>
          <Badge variant='secondary' className='tabular-nums'>
            {total}
          </Badge>
        </div>

        <div className='flex flex-wrap items-center gap-2'>
          <Badge
            variant='outline'
            className='gap-1.5 border-amber-500/30 bg-amber-500/10 font-normal text-amber-700 dark:text-amber-300'
          >
            <Clock className='size-3.5 shrink-0' aria-hidden='true' />
            <span>
              {t('Kept for {{days}} days · Auto-delete', {
                days: retentionDays,
              })}
            </span>
          </Badge>

          <Button size='sm' nativeButton={false} render={<Link to='/studio' />}>
            <Clapperboard className='size-3.5' aria-hidden='true' />
            <span>{t('Create in Studio')}</span>
          </Button>
        </div>
      </header>

      <div
        data-slot='studio-filters'
        className='flex flex-wrap items-center justify-between gap-2 border-b px-4 py-2'
      >
        <div className='flex flex-wrap items-center gap-1.5'>
          <Button
            type='button'
            size='xs'
            variant={!mineOnly ? 'secondary' : 'ghost'}
            aria-pressed={!mineOnly}
            onClick={() => {
              setMineOnly(false)
              setPage(1)
            }}
          >
            {t('All shared')}
          </Button>
          <Button
            type='button'
            size='xs'
            variant={mineOnly ? 'secondary' : 'ghost'}
            aria-pressed={mineOnly}
            onClick={() => {
              setMineOnly(true)
              setPage(1)
            }}
          >
            {t('My shares')}
          </Button>

          {availableModels.length > 0 && (
            <Select
              items={modelItems}
              value={selectedModel}
              onValueChange={(value) => {
                if (!value) return
                setSelectedModel(value)
                setPage(1)
              }}
            >
              <SelectTrigger
                aria-label={t('Filter by model')}
                size='sm'
                className='h-7 max-w-48 min-w-32 text-xs'
              >
                <SelectValue />
              </SelectTrigger>
              <SelectContent alignItemWithTrigger={false}>
                <SelectGroup>
                  {modelItems.map((entry) => (
                    <SelectItem key={entry.value} value={entry.value}>
                      {entry.label}
                    </SelectItem>
                  ))}
                </SelectGroup>
              </SelectContent>
            </Select>
          )}
        </div>

        <div className='flex flex-wrap items-center gap-2'>
          <Button
            type='button'
            size='icon-sm'
            variant='ghost'
            aria-label={t('Refresh records')}
            disabled={plazaQuery.isFetching}
            onClick={() =>
              void queryClient.invalidateQueries({ queryKey: ['studio-plaza'] })
            }
          >
            <RefreshCw
              className={cn('size-4', plazaQuery.isFetching && 'animate-spin')}
              aria-hidden='true'
            />
          </Button>

          <div role='search' className='relative w-48 sm:w-60'>
            <Search
              className='text-muted-foreground pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2'
              aria-hidden='true'
            />
            <Input
              type='search'
              value={keyword}
              onChange={(event) => {
                setKeyword(event.target.value)
                setPage(1)
              }}
              placeholder={t('Search shared videos')}
              aria-label={t('Search shared videos')}
              className='h-7 pl-8 text-xs'
            />
          </div>
        </div>
      </div>

      <div
        role='note'
        className='flex items-center gap-2 border-b bg-amber-500/10 px-4 py-1.5 text-xs text-amber-800 dark:text-amber-200'
      >
        <Clock className='size-3.5 shrink-0' aria-hidden='true' />
        <span>
          {t(
            'Only videos generated in this site’s Studio can be shared here (uploads and images are not supported). All shared videos are kept for {{days}} days and automatically deleted upon expiration.',
            { days: retentionDays }
          )}
        </span>
      </div>

      <div
        data-slot='studio-records'
        className='min-h-0 flex-1 overflow-y-auto px-4 py-4'
      >
        {bodyContent}
      </div>

      <Dialog
        open={previewItem !== null}
        onOpenChange={(open) => {
          if (!open) setPreviewItem(null)
        }}
        title={previewItem ? previewItem.model : ''}
        description={previewDescription}
        contentClassName='sm:max-w-4xl'
        footer={
          previewItem ? (
            <div className='flex w-full flex-wrap items-center justify-between gap-2'>
              <div className='flex flex-wrap items-center gap-2'>
                <Button
                  size='sm'
                  variant='outline'
                  nativeButton={false}
                  render={
                    <Link
                      to='/studio'
                      search={{
                        kind: 'video',
                        prompt: previewItem.prompt,
                        model: previewItem.model,
                      }}
                    />
                  }
                >
                  <Sparkles className='size-4' aria-hidden='true' />
                  <span>{t('Try in Studio')}</span>
                </Button>
                {previewItem.can_unshare && (
                  <Button
                    type='button'
                    size='sm'
                    variant='outline'
                    className='text-destructive hover:text-destructive'
                    onClick={() => setUnsharingItem(previewItem)}
                  >
                    <EyeOff className='size-4' aria-hidden='true' />
                    <span>{t('Unshare from Video Plaza')}</span>
                  </Button>
                )}
              </div>
              <Button
                size='sm'
                nativeButton={false}
                render={
                  <a
                    href={previewItem.video_url}
                    download={`${previewItem.model}-${previewItem.id}.mp4`}
                    target='_blank'
                    rel='noreferrer'
                  />
                }
              >
                <Download className='size-4' aria-hidden='true' />
                <span>{t('Download')}</span>
              </Button>
            </div>
          ) : undefined
        }
      >
        {previewItem && (
          <div className='space-y-4'>
            <div className='bg-muted/40 flex max-h-[60vh] items-center justify-center overflow-hidden rounded-lg border'>
              <StudioVideoPlayer
                key={previewItem.video_url}
                src={previewItem.video_url}
                preload='auto'
                width={1280}
                height={720}
                className='max-h-[58vh] w-full object-contain'
              />
            </div>

            <div className='bg-muted/30 space-y-2 rounded-lg border p-3'>
              <div className='flex items-center justify-between gap-2'>
                <span className='text-muted-foreground text-xs font-medium'>
                  {t('Prompt')}
                </span>
                <CopyButton value={previewItem.prompt} size='sm' />
              </div>
              <p className='text-sm whitespace-pre-wrap'>
                {previewItem.prompt}
              </p>
              <div className='flex flex-wrap gap-1.5 pt-1'>
                <Badge variant='secondary'>{previewItem.model}</Badge>
                {previewItem.vendor && (
                  <Badge variant='outline'>{previewItem.vendor}</Badge>
                )}
                {Object.entries(previewItem.params ?? {}).map(
                  ([key, value]) => {
                    if (value === undefined || value === null || value === '') {
                      return null
                    }
                    if (typeof value === 'object') return null
                    return (
                      <Badge key={key} variant='outline' className='font-mono'>
                        {key}: {String(value)}
                      </Badge>
                    )
                  }
                )}
              </div>
            </div>
          </div>
        )}
      </Dialog>

      <ConfirmDialog
        open={unsharingItem !== null}
        onOpenChange={(open) => {
          if (!open) setUnsharingItem(null)
        }}
        title={t('Remove from Video Plaza?')}
        desc={t(
          'This video will no longer be visible in the Video Plaza. Your own copy in Studio will remain until it expires.'
        )}
        confirmText={t('Unshare')}
        destructive
        isLoading={isUnsharing}
        handleConfirm={handleUnshareConfirm}
      />
    </div>
  )
}
