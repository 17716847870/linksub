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
  AlertCircle,
  Clock,
  Download,
  Expand,
  Film,
  FolderInput,
  Globe,
  Grid2x2,
  Image as ImageIcon,
  ImagePlus,
  LayoutGrid,
  Loader2,
  MoreHorizontal,
  Plus,
  RefreshCw,
  RotateCcw,
  Search,
  Sparkles,
  Star,
  Trash2,
} from 'lucide-react'
import { type ReactNode, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { ConfirmDialog } from '@/components/confirm-dialog'
import { CopyButton } from '@/components/copy-button'
import { EmptyState } from '@/components/empty-state'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { Input } from '@/components/ui/input'
import { Progress } from '@/components/ui/progress'
import { toIntlLocale } from '@/i18n/languages'
import { cn } from '@/lib/utils'

import {
  IMAGE_INSPIRATIONS,
  STUDIO_GALLERY_IMAGE_DND_MIME,
  STUDIO_RETENTION_SECONDS,
  VIDEO_INSPIRATIONS,
} from '../constants'
import { pauseActiveStudioVideo } from '../lib/video-playback'
import type {
  StudioGridDensity,
  StudioGroup,
  StudioItem,
  StudioKind,
} from '../types'
import { StudioVideoPlayer } from './studio-video-player'

type StudioGalleryProps = {
  items: StudioItem[]
  total: number
  favoriteTotal: number
  groups: StudioGroup[]
  activeKind: StudioKind
  kindFilter: 'all' | StudioKind
  favoritesOnly: boolean
  keyword: string
  gridDensity: StudioGridDensity
  isLoading: boolean
  isRefreshing: boolean
  page: number
  pageSize: number
  retentionDays: number
  onKindFilterChange: (kind: 'all' | StudioKind) => void
  onFavoritesOnlyChange: (favoritesOnly: boolean) => void
  onKeywordChange: (keyword: string) => void
  onGridDensityChange: (density: StudioGridDensity) => void
  onRefresh: () => void
  onNewSession: () => void
  onPageChange: (page: number) => void
  onApplyInspiration: (prompt: string) => void
  onPreview: (item: StudioItem) => void
  onToggleFavorite: (item: StudioItem) => void
  onToggleShareToPlaza: (item: StudioItem) => void
  onReusePrompt: (item: StudioItem) => void
  onUseAsReference: (url: string, label: string) => void
  onMoveToGroup: (item: StudioItem, groupId: number) => void
  onSyncItem: (item: StudioItem) => void
  onDeleteItem: (item: StudioItem) => Promise<void>
}

function parseProgressValue(progress?: string): number | null {
  if (!progress) return null
  const numeric = Number.parseFloat(progress.replace('%', '').trim())
  if (!Number.isFinite(numeric)) return null
  return Math.max(0, Math.min(100, numeric))
}

function renderStatusLabel(
  status: StudioItem['status'],
  t: (key: string) => string
): string {
  switch (status) {
    case 'queued':
      return t('Queued')
    case 'in_progress':
      return t('Generating...')
    case 'failed':
      return t('Generation failed')
    default:
      return t('Completed')
  }
}

function formatRemainingRetention(
  item: StudioItem,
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

export function StudioGallery(props: StudioGalleryProps) {
  const { t, i18n } = useTranslation()
  const [deletingItem, setDeletingItem] = useState<StudioItem | null>(null)
  const [isDeleting, setIsDeleting] = useState(false)
  const locale = toIntlLocale(i18n.resolvedLanguage || i18n.language)

  const inspirations =
    props.activeKind === 'video' ? VIDEO_INSPIRATIONS : IMAGE_INSPIRATIONS
  const hasFilters =
    props.favoritesOnly ||
    props.kindFilter !== 'all' ||
    props.keyword.trim().length > 0
  const totalPages = Math.max(1, Math.ceil(props.total / props.pageSize))

  let emptyTitle = t('No video creations yet')
  let emptyDescription = t(
    'Select a video model below, describe your scene, and click "Generate video".'
  )
  if (hasFilters) {
    emptyTitle = t('No matching records')
    emptyDescription = t(
      'Try clearing your search keyword or switching filters.'
    )
  } else if (props.activeKind === 'image') {
    emptyTitle = t('No image creations yet')
    emptyDescription = t(
      'Select an image model below, describe your scene, and click "Generate image".'
    )
  }

  let galleryBody: ReactNode
  if (props.isLoading && props.items.length === 0) {
    galleryBody = (
      <div className='flex min-h-[260px] items-center justify-center'>
        <Loader2 className='text-muted-foreground size-6 animate-spin' />
      </div>
    )
  } else if (props.items.length === 0) {
    galleryBody = (
      <div className='mx-auto flex h-full max-w-2xl items-center justify-center'>
        <EmptyState
          icon={props.activeKind === 'video' ? Film : ImageIcon}
          title={emptyTitle}
          description={emptyDescription}
          action={
            !hasFilters ? (
              <div className='flex flex-wrap justify-center gap-2'>
                {inspirations.map((item) => (
                  <Button
                    key={item.titleKey}
                    type='button'
                    size='sm'
                    variant='outline'
                    className='rounded-full'
                    onClick={() => props.onApplyInspiration(t(item.promptKey))}
                  >
                    <Sparkles className='size-3.5' aria-hidden='true' />
                    <span>{t(item.titleKey)}</span>
                  </Button>
                ))}
              </div>
            ) : (
              <Button
                type='button'
                size='sm'
                variant='outline'
                onClick={() => {
                  props.onKeywordChange('')
                  props.onFavoritesOnlyChange(false)
                  props.onKindFilterChange('all')
                }}
              >
                {t('Clear filters')}
              </Button>
            )
          }
        />
      </div>
    )
  } else {
    galleryBody = (
      <div className='mx-auto max-w-7xl space-y-4'>
        <div
          className={cn(
            'grid gap-4',
            props.gridDensity === 'comfortable'
              ? 'grid-cols-1 sm:grid-cols-2 lg:grid-cols-3'
              : 'grid-cols-2 sm:grid-cols-3 lg:grid-cols-4'
          )}
        >
          {props.items.map((item, index) => {
            const primaryMedia = item.media[0]
            const isPending =
              item.status === 'queued' || item.status === 'in_progress'
            const progressValue = parseProgressValue(item.progress)
            const createdLabel = new Date(
              item.created_at * 1000
            ).toLocaleString(locale, {
              month: 'short',
              day: 'numeric',
              hour: '2-digit',
              minute: '2-digit',
            })
            const retentionInfo = formatRemainingRetention(item, t)
            const canShareVideo =
              item.kind === 'video' &&
              item.status === 'succeeded' &&
              Boolean(item.task_id)

            return (
              <article
                key={item.id}
                className='bg-card group flex flex-col overflow-hidden rounded-xl border shadow-xs transition-shadow hover:shadow-md'
              >
                <div className='bg-muted/40 relative aspect-video w-full overflow-hidden border-b'>
                  {isPending && (
                    <div className='flex size-full flex-col items-center justify-center gap-2.5 p-4 text-center'>
                      <Loader2 className='text-primary size-6 animate-spin' />
                      <div className='space-y-1'>
                        <p className='text-sm font-medium'>
                          {renderStatusLabel(item.status, t)}
                        </p>
                        {item.progress && (
                          <p className='text-muted-foreground text-xs tabular-nums'>
                            {item.progress}
                          </p>
                        )}
                      </div>
                      {progressValue !== null && (
                        <Progress
                          value={progressValue}
                          className='w-36'
                          aria-label={t('Generation progress')}
                        />
                      )}
                      {item.task_id && (
                        <Button
                          type='button'
                          size='xs'
                          variant='ghost'
                          onClick={() => props.onSyncItem(item)}
                        >
                          <RefreshCw className='size-3' aria-hidden='true' />
                          <span>{t('Sync status')}</span>
                        </Button>
                      )}
                    </div>
                  )}

                  {!isPending && item.status === 'failed' && (
                    <div className='flex size-full flex-col items-center justify-center gap-2 p-4 text-center'>
                      <AlertCircle
                        className='text-destructive size-6'
                        aria-hidden='true'
                      />
                      <p className='text-destructive text-sm font-medium'>
                        {t('Generation failed')}
                      </p>
                      {item.fail_reason && (
                        <p className='text-muted-foreground line-clamp-3 text-xs'>
                          {item.fail_reason}
                        </p>
                      )}
                    </div>
                  )}

                  {!isPending &&
                    item.status !== 'failed' &&
                    primaryMedia?.url &&
                    primaryMedia.kind === 'video' && (
                      <StudioVideoPlayer
                        src={primaryMedia.url}
                        lazy={index >= 3}
                        width={640}
                        height={360}
                        className='size-full object-cover'
                      />
                    )}

                  {!isPending &&
                    item.status !== 'failed' &&
                    primaryMedia?.url &&
                    primaryMedia.kind === 'image' && (
                      <button
                        type='button'
                        draggable
                        className='block size-full cursor-pointer text-left'
                        aria-label={`${t('Preview')} ${item.model}`}
                        onDragStart={(event) => {
                          event.dataTransfer.effectAllowed = 'copy'
                          event.dataTransfer.setData(
                            STUDIO_GALLERY_IMAGE_DND_MIME,
                            String(item.id)
                          )
                        }}
                        onClick={() => props.onPreview(item)}
                      >
                        <img
                          src={primaryMedia.url}
                          alt={item.prompt || item.model}
                          loading={index >= 4 ? 'lazy' : 'eager'}
                          width={640}
                          height={360}
                          className='size-full object-cover transition-transform duration-200 group-hover:scale-[1.02]'
                        />
                      </button>
                    )}

                  {!isPending &&
                    item.status !== 'failed' &&
                    !primaryMedia?.url && (
                      <div className='text-muted-foreground flex size-full items-center justify-center text-xs'>
                        {t('Media preview is unavailable.')}
                      </div>
                    )}

                  <div className='pointer-events-none absolute top-2 left-2 flex items-center gap-1'>
                    <Badge
                      variant='secondary'
                      className='bg-background/85 max-w-44 gap-1 truncate backdrop-blur'
                    >
                      {item.kind === 'video' ? (
                        <Film className='size-3 shrink-0' aria-hidden='true' />
                      ) : (
                        <ImageIcon
                          className='size-3 shrink-0'
                          aria-hidden='true'
                        />
                      )}
                      <span className='truncate'>{item.model}</span>
                    </Badge>
                    {item.media.length > 1 && (
                      <Badge
                        variant='secondary'
                        className='bg-background/85 tabular-nums backdrop-blur'
                      >
                        +{item.media.length - 1}
                      </Badge>
                    )}
                    {item.kind === 'video' && item.shared_to_plaza && (
                      <Badge
                        variant='secondary'
                        className='bg-primary/90 text-primary-foreground gap-1 backdrop-blur'
                      >
                        <Globe className='size-3 shrink-0' aria-hidden='true' />
                        <span>{t('Shared')}</span>
                      </Badge>
                    )}
                  </div>

                  <div className='absolute top-2 right-2 flex items-center gap-1'>
                    {primaryMedia?.url && (
                      <Button
                        type='button'
                        size='icon-xs'
                        variant='secondary'
                        className='bg-background/85 backdrop-blur'
                        aria-label={t('Preview')}
                        onClick={() => {
                          pauseActiveStudioVideo()
                          props.onPreview(item)
                        }}
                      >
                        <Expand className='size-3' aria-hidden='true' />
                      </Button>
                    )}
                    <Button
                      type='button'
                      size='icon-xs'
                      variant='secondary'
                      className='bg-background/85 backdrop-blur'
                      aria-label={
                        item.favorite ? t('Unfavorite') : t('Favorite')
                      }
                      aria-pressed={item.favorite}
                      onClick={() => props.onToggleFavorite(item)}
                    >
                      <Star
                        className={cn(
                          'size-3',
                          item.favorite && 'fill-amber-400 text-amber-400'
                        )}
                        aria-hidden='true'
                      />
                    </Button>
                  </div>
                </div>

                <div className='flex flex-1 flex-col justify-between gap-2 p-3'>
                  <p className='line-clamp-2 text-xs leading-relaxed'>
                    {item.prompt || t('Untitled prompt')}
                  </p>

                  <div className='flex items-center justify-between gap-2 pt-1'>
                    <div className='flex min-w-0 items-center gap-1.5 text-[11px]'>
                      <span className='text-muted-foreground truncate'>
                        {createdLabel}
                      </span>
                      <span
                        className={cn(
                          'shrink-0 tabular-nums',
                          retentionInfo.urgent
                            ? 'font-medium text-amber-600 dark:text-amber-400'
                            : 'text-muted-foreground'
                        )}
                      >
                        · {retentionInfo.label}
                      </span>
                    </div>

                    <div className='flex shrink-0 items-center gap-0.5'>
                      {canShareVideo && (
                        <Button
                          type='button'
                          size='icon-xs'
                          variant={item.shared_to_plaza ? 'secondary' : 'ghost'}
                          aria-label={
                            item.shared_to_plaza
                              ? t('Unshare from Video Plaza')
                              : t('Share to Video Plaza')
                          }
                          aria-pressed={Boolean(item.shared_to_plaza)}
                          title={
                            item.shared_to_plaza
                              ? t('Unshare from Video Plaza')
                              : t('Share to Video Plaza')
                          }
                          onClick={() => props.onToggleShareToPlaza(item)}
                        >
                          <Globe
                            className={cn(
                              'size-3',
                              item.shared_to_plaza && 'text-primary'
                            )}
                            aria-hidden='true'
                          />
                        </Button>
                      )}

                      <Button
                        type='button'
                        size='icon-xs'
                        variant='ghost'
                        aria-label={t('Reuse prompt')}
                        title={t('Reuse prompt')}
                        onClick={() => props.onReusePrompt(item)}
                      >
                        <RotateCcw className='size-3' aria-hidden='true' />
                      </Button>

                      {primaryMedia?.kind === 'image' && primaryMedia.url && (
                        <Button
                          type='button'
                          size='icon-xs'
                          variant='ghost'
                          aria-label={t('Use as reference')}
                          title={t('Use as reference')}
                          onClick={() => {
                            if (primaryMedia.url) {
                              props.onUseAsReference(
                                primaryMedia.url,
                                `${item.model}-${item.id}.png`
                              )
                            }
                          }}
                        >
                          <ImagePlus className='size-3' aria-hidden='true' />
                        </Button>
                      )}

                      {item.prompt && (
                        <CopyButton
                          value={item.prompt}
                          size='icon'
                          className='size-6'
                          iconClassName='size-3'
                          variant='ghost'
                        />
                      )}

                      <DropdownMenu>
                        <DropdownMenuTrigger
                          render={
                            <Button
                              type='button'
                              size='icon-xs'
                              variant='ghost'
                              aria-label={t('More actions')}
                            />
                          }
                        >
                          <MoreHorizontal
                            className='size-3.5'
                            aria-hidden='true'
                          />
                        </DropdownMenuTrigger>
                        <DropdownMenuContent align='end' className='w-48'>
                          {primaryMedia?.url && (
                            <DropdownMenuItem
                              onClick={() => props.onPreview(item)}
                            >
                              <Expand className='size-3.5' aria-hidden='true' />
                              <span>{t('Preview')}</span>
                            </DropdownMenuItem>
                          )}
                          {primaryMedia?.url && (
                            <DropdownMenuItem
                              render={
                                <a
                                  href={primaryMedia.url}
                                  download={`${item.model}-${item.id}.${primaryMedia.kind === 'video' ? 'mp4' : 'png'}`}
                                  target='_blank'
                                  rel='noreferrer'
                                />
                              }
                            >
                              <Download
                                className='size-3.5'
                                aria-hidden='true'
                              />
                              <span>{t('Download')}</span>
                            </DropdownMenuItem>
                          )}
                          {item.task_id && (
                            <DropdownMenuItem
                              onClick={() => props.onSyncItem(item)}
                            >
                              <RefreshCw
                                className='size-3.5'
                                aria-hidden='true'
                              />
                              <span>{t('Sync status')}</span>
                            </DropdownMenuItem>
                          )}
                          {canShareVideo && (
                            <DropdownMenuItem
                              onClick={() => props.onToggleShareToPlaza(item)}
                            >
                              <Globe className='size-3.5' aria-hidden='true' />
                              <span>
                                {item.shared_to_plaza
                                  ? t('Unshare from Video Plaza')
                                  : t('Share to Video Plaza')}
                              </span>
                            </DropdownMenuItem>
                          )}
                          <DropdownMenuSeparator />
                          <DropdownMenuGroup>
                            <DropdownMenuLabel className='flex items-center gap-1.5'>
                              <FolderInput
                                className='size-3'
                                aria-hidden='true'
                              />
                              <span>{t('Move to group')}</span>
                            </DropdownMenuLabel>
                            <DropdownMenuItem
                              disabled={item.group_id === 0}
                              onClick={() => props.onMoveToGroup(item, 0)}
                            >
                              <span>{t('Default group')}</span>
                            </DropdownMenuItem>
                            {props.groups.map((group) => (
                              <DropdownMenuItem
                                key={group.id}
                                disabled={item.group_id === group.id}
                                onClick={() =>
                                  props.onMoveToGroup(item, group.id)
                                }
                              >
                                <span className='truncate'>{group.name}</span>
                              </DropdownMenuItem>
                            ))}
                          </DropdownMenuGroup>
                          <DropdownMenuSeparator />
                          <DropdownMenuItem
                            variant='destructive'
                            onClick={() => setDeletingItem(item)}
                          >
                            <Trash2 className='size-3.5' aria-hidden='true' />
                            <span>{t('Delete')}</span>
                          </DropdownMenuItem>
                        </DropdownMenuContent>
                      </DropdownMenu>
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
              disabled={props.page <= 1}
              onClick={() => props.onPageChange(props.page - 1)}
            >
              {t('Previous')}
            </Button>
            <span className='text-muted-foreground text-xs tabular-nums'>
              {props.page} / {totalPages}
            </span>
            <Button
              type='button'
              size='sm'
              variant='outline'
              disabled={props.page >= totalPages}
              onClick={() => props.onPageChange(props.page + 1)}
            >
              {t('Next')}
            </Button>
          </div>
        )}
      </div>
    )
  }

  return (
    <div data-slot='studio-gallery' className='flex min-h-0 flex-1 flex-col'>
      <div
        data-slot='studio-filters'
        className='flex flex-wrap items-center justify-between gap-2 border-b px-4 py-2'
      >
        <div className='flex flex-wrap items-center gap-1.5'>
          <span className='text-sm font-medium'>{t('Generation records')}</span>
          <Badge variant='secondary' className='tabular-nums'>
            {props.total}
          </Badge>

          <Button
            type='button'
            size='xs'
            variant={!props.favoritesOnly ? 'secondary' : 'ghost'}
            aria-pressed={!props.favoritesOnly}
            onClick={() => props.onFavoritesOnlyChange(false)}
          >
            {t('All')}
          </Button>
          <Button
            type='button'
            size='xs'
            variant={props.favoritesOnly ? 'secondary' : 'ghost'}
            aria-pressed={props.favoritesOnly}
            onClick={() => props.onFavoritesOnlyChange(!props.favoritesOnly)}
          >
            <Star
              className={cn(
                'size-3',
                props.favoritesOnly && 'fill-amber-400 text-amber-400'
              )}
              aria-hidden='true'
            />
            <span className='tabular-nums'>{props.favoriteTotal}</span>
          </Button>

          <span className='bg-border mx-1 h-4 w-px' aria-hidden='true' />

          <Button
            type='button'
            size='xs'
            variant={props.kindFilter === 'all' ? 'secondary' : 'ghost'}
            aria-pressed={props.kindFilter === 'all'}
            onClick={() => props.onKindFilterChange('all')}
          >
            {t('All media')}
          </Button>
          <Button
            type='button'
            size='xs'
            variant={props.kindFilter === 'video' ? 'secondary' : 'ghost'}
            aria-pressed={props.kindFilter === 'video'}
            onClick={() => props.onKindFilterChange('video')}
          >
            <Film className='size-3' aria-hidden='true' />
            <span>{t('Video')}</span>
          </Button>
          <Button
            type='button'
            size='xs'
            variant={props.kindFilter === 'image' ? 'secondary' : 'ghost'}
            aria-pressed={props.kindFilter === 'image'}
            onClick={() => props.onKindFilterChange('image')}
          >
            <ImageIcon className='size-3' aria-hidden='true' />
            <span>{t('Image')}</span>
          </Button>
        </div>

        <div className='flex flex-wrap items-center gap-2'>
          <Button
            type='button'
            size='icon-sm'
            variant='ghost'
            aria-label={t('Toggle grid density')}
            aria-pressed={props.gridDensity === 'compact'}
            onClick={() =>
              props.onGridDensityChange(
                props.gridDensity === 'comfortable' ? 'compact' : 'comfortable'
              )
            }
          >
            {props.gridDensity === 'comfortable' ? (
              <LayoutGrid className='size-4' aria-hidden='true' />
            ) : (
              <Grid2x2 className='size-4' aria-hidden='true' />
            )}
          </Button>

          <Button
            type='button'
            size='icon-sm'
            variant='ghost'
            aria-label={t('Refresh records')}
            disabled={props.isRefreshing}
            onClick={props.onRefresh}
          >
            <RefreshCw
              className={cn('size-4', props.isRefreshing && 'animate-spin')}
              aria-hidden='true'
            />
          </Button>

          <Button
            type='button'
            size='sm'
            variant='outline'
            onClick={props.onNewSession}
          >
            <Plus className='size-3.5' aria-hidden='true' />
            <span>{t('New session')}</span>
          </Button>

          <div role='search' className='relative w-44 sm:w-56'>
            <Search
              className='text-muted-foreground pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2'
              aria-hidden='true'
            />
            <Input
              type='search'
              value={props.keyword}
              onChange={(event) => props.onKeywordChange(event.target.value)}
              placeholder={t('Search records')}
              aria-label={t('Search records')}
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
            'All generated images and videos are stored for {{days}} days and automatically deleted upon expiration. Please download important works in time.',
            { days: props.retentionDays }
          )}
        </span>
      </div>

      <div
        data-slot='studio-records'
        className='min-h-0 flex-1 overflow-y-auto px-4 py-4'
      >
        {galleryBody}
      </div>

      <ConfirmDialog
        open={deletingItem !== null}
        onOpenChange={(open) => {
          if (!open) setDeletingItem(null)
        }}
        title={t('Delete record?')}
        desc={t(
          'This generation record and its stored media will be permanently deleted.'
        )}
        confirmText={t('Delete')}
        destructive
        isLoading={isDeleting}
        handleConfirm={async () => {
          if (!deletingItem) return
          setIsDeleting(true)
          try {
            await props.onDeleteItem(deletingItem)
            setDeletingItem(null)
          } finally {
            setIsDeleting(false)
          }
        }}
      />
    </div>
  )
}
