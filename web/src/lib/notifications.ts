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
import type { TFunction } from 'i18next'

import { formatDateTimeObject } from '@/lib/time'

export type AnnouncementKind =
  | 'default'
  | 'ongoing'
  | 'success'
  | 'warning'
  | 'error'

export interface AnnouncementRecord {
  id?: number | string
  title?: string
  content?: string
  extra?: string
  publishDate?: string | Date
  type?: AnnouncementKind | string
  popup?: boolean
  link?: string
}

export interface PopupAnnouncementItem {
  key: string
  source: 'announcement' | 'notice'
  title?: string
  content: string
  extra?: string
  publishDate?: string | Date
  type: AnnouncementKind | 'notice'
  rawNotice?: string
}

function hashString(input: string): string {
  let hash = 0
  if (!input) return '0'

  for (let i = 0; i < input.length; i += 1) {
    const chr = input.charCodeAt(i)
    hash = (hash << 5) - hash + chr
    hash |= 0
  }

  return (hash >>> 0).toString(36)
}

/**
 * Generate a content-aware fingerprint key for an announcement.
 * Including content/title/publishDate ensures edits or reused numeric IDs
 * trigger unread state and popup delivery again.
 */
export function getAnnouncementKey(item: AnnouncementRecord): string {
  if (!item) return ''

  const fingerprint = JSON.stringify({
    id: item.id ?? null,
    publishDate: item.publishDate ? String(item.publishDate) : '',
    title: (item.title ?? '').trim(),
    content: (item.content ?? '').trim(),
    extra: (item.extra ?? '').trim(),
    type: item.type ?? '',
    link: (item.link ?? '').trim(),
  })

  return `v2:${hashString(fingerprint)}`
}

export function normalizeAnnouncementKind(type?: string): AnnouncementKind {
  if (
    type === 'ongoing' ||
    type === 'success' ||
    type === 'warning' ||
    type === 'error'
  ) {
    return type
  }
  return 'default'
}

export function toPopupAnnouncementItem(
  item: AnnouncementRecord
): PopupAnnouncementItem {
  return {
    key: getAnnouncementKey(item),
    source: 'announcement',
    title: item.title?.trim() || undefined,
    content: (item.content ?? '').trim(),
    extra: item.extra?.trim() || undefined,
    publishDate: item.publishDate,
    type: normalizeAnnouncementKind(item.type),
  }
}

export function toPopupNoticeItem(
  noticeContent: string
): PopupAnnouncementItem {
  const trimmed = noticeContent.trim()
  return {
    key: `notice:${hashString(trimmed)}`,
    source: 'notice',
    content: trimmed,
    type: 'notice',
    rawNotice: trimmed,
  }
}

/**
 * Format a human-friendly relative time string for announcements.
 */
export function getAnnouncementRelativeTime(
  publishDate: string | Date,
  t: TFunction
): string {
  if (!publishDate) return ''

  const now = new Date()
  const pubDate = new Date(publishDate)

  if (Number.isNaN(pubDate.getTime())) {
    return typeof publishDate === 'string' ? publishDate : ''
  }

  const diffMs = now.getTime() - pubDate.getTime()
  const diffSeconds = Math.floor(diffMs / 1000)
  const diffMinutes = Math.floor(diffSeconds / 60)
  const diffHours = Math.floor(diffMinutes / 60)
  const diffDays = Math.floor(diffHours / 24)
  const diffWeeks = Math.floor(diffDays / 7)
  const diffMonths = Math.floor(diffDays / 30)
  const diffYears = Math.floor(diffDays / 365)

  if (diffMs < 0) return formatDateTimeObject(pubDate)

  if (diffSeconds < 60) return t('Just now')
  if (diffMinutes < 60) {
    return diffMinutes === 1
      ? t('1 minute ago')
      : t('{{count}} minutes ago', { count: diffMinutes })
  }
  if (diffHours < 24) {
    return diffHours === 1
      ? t('1 hour ago')
      : t('{{count}} hours ago', { count: diffHours })
  }
  if (diffDays < 7) {
    return diffDays === 1
      ? t('1 day ago')
      : t('{{count}} days ago', { count: diffDays })
  }
  if (diffWeeks < 4) {
    return diffWeeks === 1
      ? t('1 week ago')
      : t('{{count}} weeks ago', { count: diffWeeks })
  }
  if (diffMonths < 12) {
    return diffMonths === 1
      ? t('1 month ago')
      : t('{{count}} months ago', { count: diffMonths })
  }
  if (diffYears < 2) return t('1 year ago')

  return formatDateTimeObject(pubDate)
}
