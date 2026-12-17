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
import { useCallback, useMemo, useState } from 'react'

import { useStatus } from '@/hooks/use-status'
import {
  getAnnouncementKey,
  toPopupAnnouncementItem,
  type AnnouncementRecord,
  type PopupAnnouncementItem,
} from '@/lib/notifications'
import { useNotificationStore } from '@/stores/notification-store'

/**
 * Hook to manage system announcements, unread counts, and popup delivery.
 */
export function useNotifications() {
  const [popoverOpen, setPopoverOpen] = useState(false)

  const {
    status,
    loading: statusLoading,
    isPlaceholderData: statusIsPlaceholder,
  } = useStatus()
  const announcementsEnabled = status?.announcements_enabled ?? false
  const announcements = useMemo<AnnouncementRecord[]>(() => {
    if (!announcementsEnabled) return []
    return ((status?.announcements || []) as AnnouncementRecord[]).slice(0, 20)
  }, [announcementsEnabled, status?.announcements])

  const readAnnouncementKeys = useNotificationStore(
    (state) => state.readAnnouncementKeys
  )
  const markAnnouncementsRead = useNotificationStore(
    (state) => state.markAnnouncementsRead
  )

  const readKeySet = useMemo(
    () => new Set(readAnnouncementKeys),
    [readAnnouncementKeys]
  )

  const unreadCount = useMemo(() => {
    return announcements.filter((item) => {
      const key = getAnnouncementKey(item)
      return key ? !readKeySet.has(key) : false
    }).length
  }, [announcements, readKeySet])

  const unreadPopupItems = useMemo<PopupAnnouncementItem[]>(() => {
    const items: PopupAnnouncementItem[] = []

    for (const item of announcements) {
      if (item.popup === false) continue
      const content = (item.content ?? '').trim()
      if (!content) continue
      const key = getAnnouncementKey(item)
      if (!key || readKeySet.has(key)) continue
      items.push(toPopupAnnouncementItem(item))
    }

    return items
  }, [announcements, readKeySet])

  const isAnnouncementItemRead = useCallback(
    (item: AnnouncementRecord): boolean => {
      const key = getAnnouncementKey(item)
      return key ? readKeySet.has(key) : true
    },
    [readKeySet]
  )

  const markPopupItemRead = useCallback(
    (item: PopupAnnouncementItem) => {
      if (item.key) {
        markAnnouncementsRead([item.key])
      }
    },
    [markAnnouncementsRead]
  )

  const markAllPopupItemsRead = useCallback(
    (items: PopupAnnouncementItem[]) => {
      const keys = items.map((item) => item.key).filter(Boolean)
      if (keys.length > 0) {
        markAnnouncementsRead(keys)
      }
    },
    [markAnnouncementsRead]
  )

  const markAnnouncementsAsRead = () => {
    if (announcements.length > 0) {
      const allKeys = announcements
        .map((item) => getAnnouncementKey(item))
        .filter(Boolean)
      if (allKeys.length > 0) {
        markAnnouncementsRead(allKeys)
      }
    }
  }

  const handleOpenPopover = () => {
    markAnnouncementsAsRead()
    setPopoverOpen(true)
  }

  const handlePopoverOpenChange = (open: boolean) => {
    if (open) {
      handleOpenPopover()
      return
    }
    setPopoverOpen(false)
  }

  return {
    announcements,
    loading: statusLoading,
    isReady: !statusLoading && !statusIsPlaceholder,

    unreadCount,
    unreadPopupItems,

    popoverOpen,
    setPopoverOpen: handlePopoverOpenChange,

    openPopover: handleOpenPopover,
    closePopover: () => setPopoverOpen(false),
    isAnnouncementItemRead,
    markPopupItemRead,
    markAllPopupItemsRead,
  }
}
