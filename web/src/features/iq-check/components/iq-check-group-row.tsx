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
import { ChevronLeft, ChevronRight } from 'lucide-react'
import { useRef } from 'react'
import { useTranslation } from 'react-i18next'

import { GroupBadge } from '@/components/group-badge'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'

import type { IQCheckResultItem } from '../types'
import { IQCheckCard } from './iq-check-card'

const SCROLL_STEP_PX = 376

interface IQCheckGroupRowProps {
  groupName: string
  groupDescription?: string
  items: IQCheckResultItem[]
  isAdmin: boolean
  onPreview: (item: IQCheckResultItem) => void
  onDelete?: (item: IQCheckResultItem) => void
}

export function IQCheckGroupRow(props: IQCheckGroupRowProps) {
  const { t } = useTranslation()
  const trackRef = useRef<HTMLDivElement>(null)
  const translatedDescription = props.groupDescription
    ? t(props.groupDescription)
    : ''

  const scrollTrack = (direction: -1 | 1) => {
    trackRef.current?.scrollBy({
      left: direction * SCROLL_STEP_PX,
      behavior: 'smooth',
    })
  }

  return (
    <section
      aria-label={props.groupName}
      data-slot='iq-check-group-row'
      className='flex flex-col gap-2.5'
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
        className='flex snap-x snap-mandatory flex-nowrap gap-4 overflow-x-auto scroll-smooth pb-2'
      >
        {props.items.map((item) => (
          <div
            key={item.id}
            className='w-[320px] shrink-0 snap-start sm:w-[360px]'
          >
            <IQCheckCard
              item={item}
              isAdmin={props.isAdmin}
              hideGroupHeader
              onPreview={props.onPreview}
              onDelete={props.onDelete}
            />
          </div>
        ))}
      </div>
    </section>
  )
}
