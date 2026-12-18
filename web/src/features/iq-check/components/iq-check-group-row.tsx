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
import { useVirtualizer } from '@tanstack/react-virtual'
import { ChevronLeft, ChevronRight } from 'lucide-react'
import { memo, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { GroupBadge } from '@/components/group-badge'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { useMediaQuery } from '@/hooks/use-media-query'
import { cn } from '@/lib/utils'

import {
  createObserveNonZeroElementRect,
  getVirtualTrackPadding,
} from '../lib/virtualization'
import type { IQCheckResultItem } from '../types'
import { IQCheckCard } from './iq-check-card'

const CARD_WIDTH_COMPACT_PX = 320
const CARD_WIDTH_DESKTOP_PX = 360
const CARD_GAP_PX = 16
const ABOVE_FOLD_ROW_LIMIT = 2
const ABOVE_FOLD_CARD_LIMIT = 4
const HORIZONTAL_FALLBACK_RECT = { width: 1200, height: 360 }
const observeHorizontalTrackRect =
  createObserveNonZeroElementRect<HTMLDivElement>(HORIZONTAL_FALLBACK_RECT)

interface IQCheckGroupRowProps {
  groupName: string
  groupDescription?: string
  items: IQCheckResultItem[]
  isAdmin: boolean
  rowIndex: number
  getInitialScrollLeft?: (groupName: string) => number
  onScrollPositionChange?: (groupName: string, scrollLeft: number) => void
  onPreview: (item: IQCheckResultItem) => void
  onDelete?: (item: IQCheckResultItem) => void
}

export const IQCheckGroupRow = memo(function IQCheckGroupRow(
  props: IQCheckGroupRowProps
) {
  const { t } = useTranslation()
  const trackRef = useRef<HTMLDivElement>(null)
  const [initialScrollLeft] = useState(
    () => props.getInitialScrollLeft?.(props.groupName) ?? 0
  )
  const isCompactViewport = useMediaQuery('(max-width: 639px)')
  const cardWidth = isCompactViewport
    ? CARD_WIDTH_COMPACT_PX
    : CARD_WIDTH_DESKTOP_PX
  const scrollStepPx = cardWidth + CARD_GAP_PX

  const translatedDescription = props.groupDescription
    ? t(props.groupDescription)
    : ''

  const cardVirtualizer = useVirtualizer({
    count: props.items.length,
    getScrollElement: () => trackRef.current,
    horizontal: true,
    estimateSize: () => cardWidth,
    gap: CARD_GAP_PX,
    overscan: 1,
    initialOffset: initialScrollLeft,
    initialRect: HORIZONTAL_FALLBACK_RECT,
    observeElementRect: observeHorizontalTrackRect,
    getItemKey: (index) => props.items[index]?.id ?? index,
  })

  useEffect(() => {
    cardVirtualizer.measure()
  }, [cardWidth, cardVirtualizer])

  useLayoutEffect(() => {
    const track = trackRef.current
    if (!track || initialScrollLeft <= 0) {
      return
    }
    track.scrollLeft = initialScrollLeft
  }, [initialScrollLeft])

  const virtualCards = cardVirtualizer.getVirtualItems()
  const trackPadding = getVirtualTrackPadding(
    virtualCards,
    cardVirtualizer.getTotalSize()
  )

  const scrollTrack = (direction: -1 | 1) => {
    trackRef.current?.scrollBy({
      left: direction * scrollStepPx,
      behavior: 'smooth',
    })
  }

  const isBelowFold = props.rowIndex >= ABOVE_FOLD_ROW_LIMIT

  return (
    <section
      aria-label={props.groupName}
      data-slot='iq-check-group-row'
      className={cn(
        'flex flex-col gap-2.5 [contain:layout_style_paint]',
        isBelowFold &&
          '[contain-intrinsic-size:auto_none_auto_398px] [content-visibility:auto]'
      )}
    >
      <div className='flex flex-wrap items-center justify-between gap-2'>
        <div className='flex min-w-0 items-center gap-2'>
          <h2 className='flex min-w-0 items-center gap-2 text-sm font-semibold'>
            <GroupBadge group={props.groupName} />
            {translatedDescription ? (
              <span className='text-muted-foreground truncate text-xs font-normal'>
                {translatedDescription}
              </span>
            ) : null}
          </h2>
          <Badge
            variant='secondary'
            className='shrink-0 text-xs font-normal tabular-nums'
          >
            {t('{{count}} results', { count: props.items.length })}
          </Badge>
        </div>

        {props.items.length > 1 ? (
          <div className='flex items-center gap-1'>
            <Button
              type='button'
              size='icon-xs'
              variant='outline'
              aria-label={t('Scroll left')}
              onClick={() => scrollTrack(-1)}
            >
              <ChevronLeft className='size-3.5' aria-hidden='true' />
            </Button>
            <Button
              type='button'
              size='icon-xs'
              variant='outline'
              aria-label={t('Scroll right')}
              onClick={() => scrollTrack(1)}
            >
              <ChevronRight className='size-3.5' aria-hidden='true' />
            </Button>
          </div>
        ) : null}
      </div>

      <div
        ref={trackRef}
        data-slot='iq-check-group-track'
        onScroll={(event) =>
          props.onScrollPositionChange?.(
            props.groupName,
            event.currentTarget.scrollLeft
          )
        }
        className='flex snap-x snap-mandatory flex-nowrap overflow-x-auto scroll-smooth pb-2'
      >
        <div
          className='flex w-max flex-nowrap gap-4'
          style={{
            paddingInlineStart: trackPadding.start,
            paddingInlineEnd: trackPadding.end,
          }}
        >
          {virtualCards.map((virtualCard) => {
            const item = props.items[virtualCard.index]
            if (!item) {
              return null
            }
            const prioritySlot =
              !isBelowFold && virtualCard.index < ABOVE_FOLD_CARD_LIMIT
                ? props.rowIndex * ABOVE_FOLD_CARD_LIMIT + virtualCard.index
                : undefined

            return (
              <div
                key={item.id}
                data-index={virtualCard.index}
                className='w-[320px] shrink-0 snap-start sm:w-[360px]'
              >
                <IQCheckCard
                  item={item}
                  isAdmin={props.isAdmin}
                  hideGroupHeader
                  prioritySlot={prioritySlot}
                  onPreview={props.onPreview}
                  onDelete={props.onDelete}
                />
              </div>
            )
          })}
        </div>
      </div>
    </section>
  )
})
