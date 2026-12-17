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
import { useRouterState } from '@tanstack/react-router'
import { useEffect, useRef, useState } from 'react'

import { AnnouncementModal } from '@/components/announcement-modal'
import { useNotifications } from '@/hooks/use-notifications'
import type { PopupAnnouncementItem } from '@/lib/notifications'

const SUPPRESSED_ROUTE_PREFIXES = [
  '/sign-in',
  '/sign-up',
  '/register',
  '/forgot-password',
  '/reset',
  '/otp',
  '/oauth',
  '/setup',
  '/401',
  '/403',
  '/404',
  '/500',
  '/503',
]

function isSuppressedRoute(pathname: string): boolean {
  return SUPPRESSED_ROUTE_PREFIXES.some(
    (prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`)
  )
}

/**
 * Automatically displays a centered modal when a user enters the app and there
 * are unread system announcements or an unread system notice.
 */
export function AnnouncementAutoPopup() {
  const pathname = useRouterState({
    select: (state) => state.location.pathname,
  })
  const {
    isReady,
    unreadPopupItems,
    markPopupItemRead,
    markAllPopupItemsRead,
  } = useNotifications()

  const [open, setOpen] = useState(false)
  const [modalItems, setModalItems] = useState<PopupAnnouncementItem[]>([])
  const dismissedKeysRef = useRef<Set<string>>(new Set())

  const suppressed = isSuppressedRoute(pathname)

  useEffect(() => {
    if (suppressed || !isReady || open) return

    const pending = unreadPopupItems.filter(
      (item) => !dismissedKeysRef.current.has(item.key)
    )
    if (pending.length === 0) return

    setModalItems(pending)
    setOpen(true)
  }, [suppressed, isReady, open, unreadPopupItems])

  const handleAcknowledgeCurrent = (item: PopupAnnouncementItem) => {
    dismissedKeysRef.current.add(item.key)
    markPopupItemRead(item)
  }

  const handleAcknowledgeAll = (items: PopupAnnouncementItem[]) => {
    for (const item of items) {
      dismissedKeysRef.current.add(item.key)
    }
    markAllPopupItemsRead(items)
  }

  const handleOpenChange = (nextOpen: boolean) => {
    if (!nextOpen) {
      handleAcknowledgeAll(modalItems)
      setOpen(false)
      return
    }
    setOpen(true)
  }

  if (suppressed || modalItems.length === 0) {
    return null
  }

  return (
    <AnnouncementModal
      open={open}
      onOpenChange={handleOpenChange}
      items={modalItems}
      isRead={false}
      onAcknowledgeCurrent={handleAcknowledgeCurrent}
      onAcknowledgeAll={handleAcknowledgeAll}
    />
  )
}
