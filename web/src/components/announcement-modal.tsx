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
  AlertTriangle,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock,
  Eye,
  Info,
  X,
} from 'lucide-react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'

import { RichContent } from '@/components/rich-content'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from '@/components/ui/dialog'
import { ScrollArea } from '@/components/ui/scroll-area'
import {
  getAnnouncementRelativeTime,
  type PopupAnnouncementItem,
} from '@/lib/notifications'
import { formatDateTimeObject } from '@/lib/time'
import { cn } from '@/lib/utils'

interface AnnouncementModalProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  items: PopupAnnouncementItem[]
  isRead?: boolean
  onAcknowledgeCurrent?: (item: PopupAnnouncementItem) => void
  onAcknowledgeAll?: (items: PopupAnnouncementItem[]) => void
}

interface VisualTheme {
  headerClass: string
  iconBoxClass: string
  pillClass: string
  accentBarClass: string
  badgeLabelKey: string
  Icon: typeof Info
}

function getAnnouncementTheme(
  type: PopupAnnouncementItem['type']
): VisualTheme {
  switch (type) {
    case 'success':
      return {
        headerClass:
          'from-emerald-500/15 via-emerald-500/5 to-transparent dark:from-emerald-500/20 dark:via-emerald-500/8',
        iconBoxClass:
          'bg-emerald-500 text-white shadow-sm shadow-emerald-500/30',
        pillClass:
          'bg-emerald-500/15 text-emerald-700 dark:bg-emerald-500/20 dark:text-emerald-300',
        accentBarClass: 'before:bg-emerald-500',
        badgeLabelKey: 'Announcement',
        Icon: CheckCircle2,
      }
    case 'warning':
      return {
        headerClass:
          'from-amber-500/15 via-amber-500/5 to-transparent dark:from-amber-500/20 dark:via-amber-500/8',
        iconBoxClass: 'bg-amber-500 text-white shadow-sm shadow-amber-500/30',
        pillClass:
          'bg-amber-500/15 text-amber-700 dark:bg-amber-500/20 dark:text-amber-300',
        accentBarClass: 'before:bg-amber-500',
        badgeLabelKey: 'Announcement',
        Icon: AlertTriangle,
      }
    case 'error':
      return {
        headerClass:
          'from-rose-500/15 via-rose-500/5 to-transparent dark:from-rose-500/20 dark:via-rose-500/8',
        iconBoxClass: 'bg-rose-500 text-white shadow-sm shadow-rose-500/30',
        pillClass:
          'bg-rose-500/15 text-rose-700 dark:bg-rose-500/20 dark:text-rose-300',
        accentBarClass: 'before:bg-rose-500',
        badgeLabelKey: 'Announcement',
        Icon: AlertCircle,
      }
    case 'notice':
      return {
        headerClass:
          'from-indigo-500/15 via-blue-500/5 to-transparent dark:from-indigo-500/25 dark:via-blue-500/10',
        iconBoxClass: 'bg-indigo-500 text-white shadow-sm shadow-indigo-500/35',
        pillClass:
          'bg-indigo-500/15 text-indigo-700 dark:bg-indigo-500/20 dark:text-indigo-200',
        accentBarClass: 'before:bg-indigo-500',
        badgeLabelKey: 'Notice',
        Icon: Info,
      }
    default:
      return {
        headerClass:
          'from-indigo-500/15 via-blue-500/5 to-transparent dark:from-indigo-500/25 dark:via-blue-500/10',
        iconBoxClass: 'bg-indigo-500 text-white shadow-sm shadow-indigo-500/35',
        pillClass:
          'bg-indigo-500/15 text-indigo-700 dark:bg-indigo-500/20 dark:text-indigo-200',
        accentBarClass: 'before:bg-indigo-500',
        badgeLabelKey: 'Announcement',
        Icon: Info,
      }
  }
}

export function AnnouncementModal(props: AnnouncementModalProps) {
  const { t } = useTranslation()
  const [rawIndex, setRawIndex] = useState(0)

  const total = props.items.length
  const safeIndex = total > 0 ? Math.min(rawIndex, total - 1) : 0
  const current = total > 0 ? props.items[safeIndex] : null

  if (!current) {
    return null
  }

  const theme = getAnnouncementTheme(current.type)
  const IconComponent = theme.Icon
  const isRead = props.isRead ?? false
  const hasMultiple = total > 1
  const isLast = safeIndex >= total - 1

  const defaultHeading =
    current.source === 'notice'
      ? t('System Notice')
      : t('System Announcement')
  const heading = current.title || defaultHeading

  const publishDateObj = current.publishDate
    ? new Date(current.publishDate)
    : null
  const hasValidDate =
    publishDateObj !== null && !Number.isNaN(publishDateObj.getTime())
  const relativeTime = hasValidDate
    ? getAnnouncementRelativeTime(publishDateObj, t)
    : ''
  const absoluteTime = hasValidDate
    ? formatDateTimeObject(publishDateObj).replaceAll('-', '/')
    : ''

  const handleOpenChange = (nextOpen: boolean) => {
    if (!nextOpen) {
      setRawIndex(0)
    }
    props.onOpenChange(nextOpen)
  }

  const handlePrev = () => {
    setRawIndex((idx) => Math.max(0, idx - 1))
  }

  const handleNext = () => {
    props.onAcknowledgeCurrent?.(current)
    setRawIndex((idx) => Math.min(total - 1, idx + 1))
  }

  const handleConfirmClose = () => {
    if (hasMultiple) {
      props.onAcknowledgeAll?.(props.items)
    } else {
      props.onAcknowledgeCurrent?.(current)
    }
    handleOpenChange(false)
  }

  let footerLeftContent: React.ReactNode
  if (hasMultiple) {
    footerLeftContent = (
      <div className='flex items-center gap-1.5'>
        <Button
          type='button'
          variant='outline'
          size='icon-sm'
          disabled={safeIndex === 0}
          onClick={handlePrev}
          aria-label={t('Previous')}
        >
          <ChevronLeft className='size-4' />
        </Button>
        <span className='text-muted-foreground min-w-10 text-center text-xs tabular-nums'>
          {safeIndex + 1} / {total}
        </span>
        <Button
          type='button'
          variant='outline'
          size='icon-sm'
          disabled={isLast}
          onClick={handleNext}
          aria-label={t('Next')}
        >
          <ChevronRight className='size-4' />
        </Button>
      </div>
    )
  } else if (isRead) {
    footerLeftContent = (
      <span className='text-muted-foreground inline-flex items-center gap-1.5 text-xs'>
        <Info className='size-3.5 shrink-0' aria-hidden='true' />
        <span>{t('You have read this announcement')}</span>
      </span>
    )
  } else {
    footerLeftContent = (
      <span className='text-muted-foreground inline-flex items-center gap-1.5 text-xs'>
        <Info className='size-3.5 shrink-0' aria-hidden='true' />
        <span>{t('New announcement')}</span>
      </span>
    )
  }

  return (
    <Dialog open={props.open} onOpenChange={handleOpenChange}>
      <DialogContent
        showCloseButton={false}
        className='border-border/80 bg-card text-card-foreground gap-0 overflow-hidden rounded-2xl border p-0 shadow-2xl sm:max-w-xl'
      >
        <div
          className={cn(
            'border-border/60 relative border-b bg-gradient-to-br px-6 pt-6 pb-5',
            theme.headerClass
          )}
        >
          <div className='flex items-center justify-between gap-3'>
            <div className='flex items-center gap-2.5'>
              <span
                className={cn(
                  'inline-flex size-9 shrink-0 items-center justify-center rounded-xl',
                  theme.iconBoxClass
                )}
                aria-hidden='true'
              >
                <IconComponent className='size-5' />
              </span>
              <span
                className={cn(
                  'inline-flex items-center rounded-md px-2.5 py-0.5 text-xs font-medium',
                  theme.pillClass
                )}
              >
                {t(theme.badgeLabelKey)}
              </span>
            </div>

            <DialogClose
              render={
                <Button
                  type='button'
                  variant='ghost'
                  size='icon-sm'
                  className='bg-muted/60 text-muted-foreground hover:bg-muted hover:text-foreground size-8 rounded-lg'
                  aria-label={t('Close')}
                />
              }
            >
              <X className='size-4' />
            </DialogClose>
          </div>

          <DialogTitle className='mt-4 text-xl leading-snug font-semibold tracking-tight'>
            {heading}
          </DialogTitle>

          <DialogDescription className='text-muted-foreground mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs'>
            {hasValidDate ? (
              <span className='inline-flex items-center gap-1.5'>
                <Clock className='size-3.5 shrink-0' aria-hidden='true' />
                <span>
                  {relativeTime ? `${relativeTime} · ` : ''}
                  {absoluteTime}
                </span>
              </span>
            ) : null}
            <span className='inline-flex items-center gap-1'>
              <Eye className='size-3.5 shrink-0' aria-hidden='true' />
              <span>{isRead ? t('Read') : t('Unread')}</span>
            </span>
          </DialogDescription>
        </div>

        <ScrollArea className='max-h-[min(52vh,26rem)]'>
          <div className='px-6 py-5'>
            <div
              className={cn(
                'relative pl-4 text-sm leading-relaxed before:absolute before:inset-y-0.5 before:left-0 before:w-[3px] before:rounded-full',
                theme.accentBarClass
              )}
            >
              <RichContent breaks content={current.content} />
            </div>

            {current.extra ? (
              <div className='bg-muted/40 text-muted-foreground mt-4 rounded-lg px-3.5 py-2.5 text-xs'>
                <RichContent breaks content={current.extra} />
              </div>
            ) : null}
          </div>
        </ScrollArea>

        <div className='border-border/60 bg-muted/30 flex items-center justify-between gap-3 border-t px-6 py-4'>
          <div>{footerLeftContent}</div>

          <div className='flex items-center gap-2'>
            {hasMultiple && !isLast ? (
              <>
                <Button
                  type='button'
                  variant='ghost'
                  size='sm'
                  onClick={handleConfirmClose}
                >
                  {t('Mark all as read')}
                </Button>
                <Button type='button' size='sm' onClick={handleNext}>
                  {t('Next')}
                </Button>
              </>
            ) : (
              <Button
                type='button'
                variant={isRead ? 'secondary' : 'default'}
                size='sm'
                className='min-w-18'
                onClick={handleConfirmClose}
              >
                {isRead ? t('Close') : t('Got it')}
              </Button>
            )}
          </div>
        </div>
      </DialogContent>
    </Dialog>
  )
}
