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
import { useEffect, useRef, useState } from 'react'

import {
  claimActiveStudioVideo,
  releaseActiveStudioVideo,
} from '../lib/video-playback'

export type StudioVideoPlayerProps = {
  src: string
  width: number
  height: number
  className?: string
  lazy?: boolean
  preload?: 'none' | 'metadata' | 'auto'
}

function supportsNativeLazyMedia(): boolean {
  return (
    typeof HTMLMediaElement !== 'undefined' &&
    Object.hasOwn(HTMLMediaElement.prototype, 'loading')
  )
}

export function StudioVideoPlayer(props: StudioVideoPlayerProps) {
  const videoRef = useRef<HTMLVideoElement | null>(null)
  const nativeLazySupported = supportsNativeLazyMedia()
  const needsObserverFallback = Boolean(props.lazy && !nativeLazySupported)
  const [activated, setActivated] = useState(!needsObserverFallback)

  useEffect(() => {
    if (!needsObserverFallback) {
      setActivated(true)
      return
    }
    const element = videoRef.current
    if (!element) {
      return
    }
    if (typeof IntersectionObserver === 'undefined') {
      setActivated(true)
      return
    }

    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting) {
            setActivated(true)
            observer.disconnect()
            break
          }
        }
      },
      { rootMargin: '200px 0px' }
    )
    observer.observe(element)
    return () => {
      observer.disconnect()
    }
  }, [needsObserverFallback, props.src])

  useEffect(() => {
    const element = videoRef.current
    return () => {
      releaseActiveStudioVideo(element)
    }
  }, [])

  const desiredPreload = props.preload ?? 'metadata'
  const effectivePreload = activated ? desiredPreload : 'none'
  const effectiveSrc = activated ? props.src : undefined
  const lazyAttr = props.lazy
    ? ({ loading: 'lazy' } as Record<string, string>)
    : undefined

  return (
    <video
      ref={videoRef}
      src={effectiveSrc}
      controls
      playsInline
      preload={effectivePreload}
      width={props.width}
      height={props.height}
      className={props.className}
      {...lazyAttr}
      onPlay={() => {
        if (videoRef.current) {
          claimActiveStudioVideo(videoRef.current)
        }
      }}
      onPause={() => {
        releaseActiveStudioVideo(videoRef.current)
      }}
      onEnded={() => {
        releaseActiveStudioVideo(videoRef.current)
      }}
    />
  )
}
