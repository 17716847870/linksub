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
import { type RefObject, useEffect, useRef, useState } from 'react'

export const IQ_CHECK_IFRAME_SCROLL_SETTLE_MS = 100
export const IQ_CHECK_IFRAME_OFFSCREEN_UNMOUNT_MS = 300
const INITIAL_STAGGER_STEP_MS = 40
const INITIAL_STAGGER_MAX_MS = 200

type IntersectionListener = (isIntersecting: boolean) => void

let sharedObserver: IntersectionObserver | null = null
const activeListeners = new Map<Element, IntersectionListener>()

function ensureSharedObserver(): IntersectionObserver | null {
  if (typeof IntersectionObserver === 'undefined') {
    return null
  }
  if (!sharedObserver) {
    sharedObserver = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          activeListeners.get(entry.target)?.(entry.isIntersecting)
        }
      },
      {
        rootMargin: '80px 120px',
        threshold: 0.01,
      }
    )
  }
  return sharedObserver
}

function observeCardVisibility(
  element: Element,
  listener: IntersectionListener
): () => void {
  const observer = ensureSharedObserver()
  if (!observer) {
    return () => {}
  }
  activeListeners.set(element, listener)
  observer.observe(element)
  return () => {
    activeListeners.delete(element)
    observer.unobserve(element)
    if (activeListeners.size === 0 && sharedObserver) {
      sharedObserver.disconnect()
      sharedObserver = null
    }
  }
}

export function useDeferredIframeMount(options: {
  containerRef: RefObject<HTMLElement | null>
  enabled: boolean
  prioritySlot?: number
}): boolean {
  const supportsObserver = typeof IntersectionObserver !== 'undefined'
  const [shouldMount, setShouldMount] = useState(
    () => options.enabled && !supportsObserver
  )
  const hasMountedOnceRef = useRef(false)
  const prioritySlotRef = useRef(options.prioritySlot)
  prioritySlotRef.current = options.prioritySlot

  useEffect(() => {
    if (!options.enabled) {
      setShouldMount(false)
      return
    }
    if (typeof IntersectionObserver === 'undefined') {
      setShouldMount(true)
      return
    }

    const element = options.containerRef.current
    if (!element) {
      return
    }

    let mountTimer: ReturnType<typeof setTimeout> | null = null
    let unmountTimer: ReturnType<typeof setTimeout> | null = null
    let isMounted = false

    const clearTimers = () => {
      if (mountTimer !== null) {
        clearTimeout(mountTimer)
        mountTimer = null
      }
      if (unmountTimer !== null) {
        clearTimeout(unmountTimer)
        unmountTimer = null
      }
    }

    const unsubscribe = observeCardVisibility(element, (isIntersecting) => {
      if (isIntersecting) {
        if (unmountTimer !== null) {
          clearTimeout(unmountTimer)
          unmountTimer = null
        }
        if (isMounted || mountTimer !== null) {
          return
        }

        const slot = prioritySlotRef.current
        const delayMs =
          !hasMountedOnceRef.current && slot !== undefined
            ? Math.min(slot * INITIAL_STAGGER_STEP_MS, INITIAL_STAGGER_MAX_MS)
            : IQ_CHECK_IFRAME_SCROLL_SETTLE_MS

        if (delayMs === 0) {
          isMounted = true
          hasMountedOnceRef.current = true
          setShouldMount(true)
          return
        }

        mountTimer = setTimeout(() => {
          mountTimer = null
          isMounted = true
          hasMountedOnceRef.current = true
          setShouldMount(true)
        }, delayMs)
        return
      }

      if (mountTimer !== null) {
        clearTimeout(mountTimer)
        mountTimer = null
      }
      if (isMounted && unmountTimer === null) {
        unmountTimer = setTimeout(() => {
          unmountTimer = null
          isMounted = false
          setShouldMount(false)
        }, IQ_CHECK_IFRAME_OFFSCREEN_UNMOUNT_MS)
      }
    })

    return () => {
      clearTimers()
      unsubscribe()
    }
  }, [options.containerRef, options.enabled])

  return shouldMount
}
