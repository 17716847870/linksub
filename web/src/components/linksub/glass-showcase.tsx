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
import { Infinity as InfinityIcon, Rotate3D } from 'lucide-react'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'

import thumbnail from '@/assets/linksub/deepseek-thumb.webp'
import poster from '@/assets/linksub/deepseek.webp'
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'
import {
  readThemePreference,
  THEME_STORAGE_KEYS,
  writeThemePreference,
} from '@/lib/theme-storage'

const artworkOptions = new Set(['ring', 'deepseek'])

export function GlassShowcase(props: { paused: boolean; children: ReactNode }) {
  const { t } = useTranslation()
  const [artwork, setArtwork] = useState(() =>
    readThemePreference(THEME_STORAGE_KEYS.artwork, artworkOptions, 'deepseek')
  )
  return (
    <div className='linksub-showcase'>
      <div className='linksub-artwork'>
        {artwork === 'deepseek' ? (
          <CharacterViewer paused={props.paused} />
        ) : (
          props.children
        )}
      </div>
      <ToggleGroup
        className='linksub-artwork-picker'
        aria-label={t('Homepage artwork')}
        spacing={1}
        value={[artwork]}
        onValueChange={([next]) => {
          if (!next) return
          setArtwork(next)
          writeThemePreference(THEME_STORAGE_KEYS.artwork, next)
        }}
      >
        <ToggleGroupItem value='ring'>
          <InfinityIcon className='size-5' aria-hidden='true' />{' '}
          {t('Glass ring')}
        </ToggleGroupItem>
        <ToggleGroupItem value='deepseek'>
          <img src={thumbnail} alt='' className='size-7 rounded-full' />{' '}
          {t('DeepSeek')}
        </ToggleGroupItem>
      </ToggleGroup>
    </div>
  )
}

type CharacterPlayback = Awaited<
  ReturnType<typeof import('./character').mountCharacter>
>

function CharacterViewer(props: { paused: boolean }) {
  const { t } = useTranslation()
  const canvas = useRef<HTMLCanvasElement>(null)
  const playback = useRef<CharacterPlayback>(undefined)
  const paused = useRef(props.paused)
  const drag = useRef({ x: 0, angle: 0 })
  const [angle, setAngle] = useState(0)
  const hint = t('Drag to rotate or use the arrow keys')

  useEffect(() => {
    paused.current = props.paused
    playback.current?.setPaused(props.paused)
  }, [props.paused])

  useEffect(() => {
    const element = canvas.current
    if (!element || !window.WebGL2RenderingContext) return
    const controller = new AbortController()
    const signal = controller.signal
    void import('./character')
      .then(({ mountCharacter }) => {
        if (!signal.aborted) return mountCharacter(element, signal)
      })
      .then((player) => {
        if (signal.aborted) {
          player?.dispose()
          return
        }
        playback.current = player
        player?.setPaused(paused.current)
      })
      .catch(() => {
        // Leave the rendered poster in place if the model cannot load.
        delete element.dataset.ready
      })
    return () => {
      controller.abort()
      playback.current?.dispose()
      playback.current = undefined
    }
  }, [])

  function rotate(degrees: number) {
    const next = ((Math.round(degrees) % 360) + 360) % 360
    setAngle(next)
    playback.current?.rotate(next)
  }

  return (
    <div className='linksub-character'>
      <img
        src={poster}
        alt={t('DeepSeek 3D character')}
        className='size-full object-contain'
      />
      <canvas
        className='linksub-live cursor-grab touch-pan-y rounded-2xl active:cursor-grabbing'
        ref={canvas}
        role='slider'
        tabIndex={0}
        aria-label={t('DeepSeek 3D character')}
        aria-valuemin={0}
        aria-valuemax={359}
        aria-valuenow={angle}
        aria-valuetext={`${angle}°`}
        title={hint}
        aria-description={hint}
        onPointerDown={(event) => {
          if (!event.isPrimary || event.button !== 0) return
          event.currentTarget.setPointerCapture(event.pointerId)
          drag.current = { x: event.clientX, angle }
        }}
        onPointerMove={(event) => {
          if (
            !event.currentTarget.hasPointerCapture(event.pointerId) ||
            !event.isPrimary
          ) {
            return
          }
          const turns =
            (event.clientX - drag.current.x) / event.currentTarget.clientWidth
          rotate(drag.current.angle + turns * 360)
        }}
        onKeyDown={(event) => {
          const angles: Record<string, number> = {
            ArrowLeft: angle - 15,
            ArrowRight: angle + 15,
            ArrowUp: angle + 15,
            ArrowDown: angle - 15,
            Home: 0,
            End: 359,
          }
          if (!Object.hasOwn(angles, event.key)) return
          event.preventDefault()
          rotate(angles[event.key])
        }}
      />
      <Rotate3D
        className='text-muted-foreground pointer-events-none absolute right-2 bottom-2 size-5'
        aria-hidden='true'
      />
    </div>
  )
}
