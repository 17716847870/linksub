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
import { AlertTriangle, Clock, Expand, Gauge, Trash2 } from 'lucide-react'
import { memo, useMemo, useRef } from 'react'
import { useTranslation } from 'react-i18next'

import { GroupBadge } from '@/components/group-badge'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { toIntlLocale } from '@/i18n/languages'
import { cn } from '@/lib/utils'

import { useDeferredIframeMount } from '../hooks/use-deferred-iframe-mount'
import {
  buildSandboxedHtmlDoc,
  formatDurationMs,
  formatIQCheckRetention,
} from '../lib/sandbox'
import type { IQCheckResultItem } from '../types'

interface IQCheckCardProps {
  item: IQCheckResultItem
  isAdmin: boolean
  hideGroupHeader?: boolean
  prioritySlot?: number
  onPreview: (item: IQCheckResultItem) => void
  onDelete?: (item: IQCheckResultItem) => void
}

export const IQCheckCard = memo(function IQCheckCard(props: IQCheckCardProps) {
  const { t, i18n } = useTranslation()
  const locale = toIntlLocale(i18n.resolvedLanguage || i18n.language)
  const previewContainerRef = useRef<HTMLDivElement>(null)
  const isSuccess = props.item.status === 'succeeded'

  const shouldMountIframe = useDeferredIframeMount({
    containerRef: previewContainerRef,
    enabled: isSuccess && Boolean(props.item.html_content),
    prioritySlot: props.prioritySlot,
  })

  const sandboxedDoc = useMemo(() => {
    if (!shouldMountIframe || !isSuccess || !props.item.html_content) {
      return ''
    }
    return buildSandboxedHtmlDoc(props.item.html_content)
  }, [shouldMountIframe, isSuccess, props.item.html_content])

  const retention = formatIQCheckRetention(
    props.item.created_at,
    props.item.expires_at,
    t
  )
  const createdTime = new Date(props.item.created_at * 1000).toLocaleString(
    locale
  )
  const durationLabel = formatDurationMs(props.item.duration_ms, locale)
  const groupDescription = props.item.group_description
    ? t(props.item.group_description)
    : ''

  return (
    <article className='bg-card text-card-foreground group flex flex-col overflow-hidden rounded-xl border shadow-xs transition-shadow [contain:layout_style_paint] hover:shadow-md'>
      <div
        ref={previewContainerRef}
        className='bg-muted/40 relative aspect-[16/10] w-full overflow-hidden border-b'
      >
        {isSuccess ? (
          <button
            type='button'
            className='focus-visible:ring-ring relative block size-full cursor-pointer overflow-hidden bg-white text-left outline-none focus-visible:ring-2'
            onClick={() => props.onPreview(props.item)}
            aria-label={t('Preview HTML from {{group}}', {
              group: props.item.group_name,
            })}
          >
            {shouldMountIframe ? (
              <iframe
                sandbox='allow-scripts'
                referrerPolicy='no-referrer'
                tabIndex={-1}
                srcDoc={sandboxedDoc}
                title={t('HTML preview for {{group}}', {
                  group: props.item.group_name,
                })}
                className='pointer-events-none h-[200%] w-[200%] origin-top-left scale-50 border-0 bg-white'
              />
            ) : (
              <Skeleton
                aria-hidden='true'
                data-slot='iq-check-preview-placeholder'
                className='size-full rounded-none'
              />
            )}
            <span className='bg-background/85 text-foreground pointer-events-none absolute right-2.5 bottom-2.5 inline-flex items-center gap-1 rounded-md border px-2 py-1 text-xs font-medium opacity-0 shadow-xs backdrop-blur-xs transition-opacity group-focus-within:opacity-100 group-hover:opacity-100'>
              <Expand className='size-3.5' aria-hidden='true' />
              <span>{t('Inspect')}</span>
            </span>
          </button>
        ) : (
          <div className='flex size-full flex-col items-center justify-center gap-2 p-4 text-center'>
            <AlertTriangle
              className='text-destructive size-7 shrink-0'
              aria-hidden='true'
            />
            <p className='text-destructive text-sm font-medium'>
              {t('Check failed')}
            </p>
            {props.item.error_message ? (
              <p className='text-muted-foreground line-clamp-3 max-w-full text-xs break-words'>
                {props.item.error_message}
              </p>
            ) : null}
          </div>
        )}
      </div>

      <header className='flex items-start justify-between gap-2 px-3.5 pt-3 pb-1.5'>
        <div className='min-w-0 flex-1'>
          {!props.hideGroupHeader ? (
            <div className='mb-1 flex min-w-0 items-center gap-1.5'>
              <h3 className='min-w-0 truncate text-sm font-semibold'>
                <GroupBadge group={props.item.group_name} />
              </h3>
              {groupDescription ? (
                <span className='text-muted-foreground truncate text-xs'>
                  {groupDescription}
                </span>
              ) : null}
            </div>
          ) : null}
          <div className='flex flex-wrap items-center gap-1.5'>
            {props.hideGroupHeader ? (
              <h3 className='truncate font-mono text-sm font-semibold'>
                {props.item.model}
              </h3>
            ) : (
              <p className='text-muted-foreground truncate font-mono text-xs'>
                {props.item.model}
              </p>
            )}
            {props.item.reasoning_effort ? (
              <Badge
                variant='outline'
                className='h-4 shrink-0 px-1.5 font-mono text-[10px] font-normal'
              >
                {props.item.reasoning_effort}
              </Badge>
            ) : null}
          </div>
        </div>

        <Badge
          variant={isSuccess ? 'secondary' : 'destructive'}
          className='shrink-0 text-[11px]'
        >
          {isSuccess ? t('HTML') : t('Failed')}
        </Badge>
      </header>

      <div className='text-muted-foreground flex flex-wrap items-center gap-x-3 gap-y-1 px-3.5 pb-2.5 text-xs'>
        <span className='inline-flex items-center gap-1 tabular-nums'>
          <Clock className='size-3.5 shrink-0' aria-hidden='true' />
          <span>{createdTime}</span>
        </span>
        <span className='inline-flex items-center gap-1 tabular-nums'>
          <Gauge className='size-3.5 shrink-0' aria-hidden='true' />
          <span>{durationLabel}</span>
        </span>
      </div>

      <footer className='bg-muted/30 mt-auto flex items-center justify-between gap-2 border-t px-3.5 py-2'>
        <span
          className={cn(
            'text-xs tabular-nums',
            retention.urgent
              ? 'font-medium text-amber-600 dark:text-amber-400'
              : 'text-muted-foreground'
          )}
        >
          {retention.label}
        </span>

        <div className='flex items-center gap-1'>
          {isSuccess ? (
            <Button
              type='button'
              size='xs'
              variant='outline'
              onClick={() => props.onPreview(props.item)}
            >
              <Expand className='size-3.5' aria-hidden='true' />
              <span>{t('Full preview')}</span>
            </Button>
          ) : null}

          {props.isAdmin && props.onDelete ? (
            <Button
              type='button'
              size='icon-xs'
              variant='ghost'
              className='text-muted-foreground hover:text-destructive'
              aria-label={t('Delete IQ check result')}
              title={t('Delete')}
              onClick={() => props.onDelete?.(props.item)}
            >
              <Trash2 className='size-3.5' aria-hidden='true' />
            </Button>
          ) : null}
        </div>
      </footer>
    </article>
  )
})
