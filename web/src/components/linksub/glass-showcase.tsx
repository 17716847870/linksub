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
import { Code2, Rotate3D } from 'lucide-react'
import { motion } from 'motion/react'
import { lazy, Suspense, useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'

import claudeThumbnail from '@/assets/linksub/claude-thumb.webp'
import claudePoster from '@/assets/linksub/claude.webp'
import deepseekThumbnail from '@/assets/linksub/deepseek-thumb.webp'
import deepseekPoster from '@/assets/linksub/deepseek.webp'
import geminiThumbnail from '@/assets/linksub/gemini-thumb.webp'
import geminiPoster from '@/assets/linksub/gemini.webp'
import gptThumbnail from '@/assets/linksub/gpt-thumb.webp'
import gptPoster from '@/assets/linksub/gpt.webp'
import { LoadingState } from '@/components/loading-state'
import { Button } from '@/components/ui/button'
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'
import { MOTION_TRANSITION } from '@/lib/motion'
import {
  readThemePreference,
  THEME_STORAGE_KEYS,
  writeThemePreference,
} from '@/lib/theme-storage'

import type { Character } from './character'

const CharacterExportDialog = lazy(() => import('./character-export-dialog'))

const posters: Record<Character, string> = {
  deepseek: deepseekPoster,
  gpt: gptPoster,
  claude: claudePoster,
  gemini: geminiPoster,
}
const artworkOptions = new Set(Object.keys(posters) as Character[])

export function GlassShowcase(props: { paused: boolean }) {
  const { t } = useTranslation()
  const [artwork, setArtwork] = useState<Character>(() =>
    readThemePreference(THEME_STORAGE_KEYS.artwork, artworkOptions, 'deepseek')
  )
  const [switched, setSwitched] = useState(false)
  const [exportOpen, setExportOpen] = useState(false)

  return (
    <div className='linksub-showcase'>
      <div className='linksub-artwork'>
        <CharacterViewer
          key={artwork}
          character={artwork}
          switched={switched}
          paused={props.paused || exportOpen}
        />
      </div>
      <div className='linksub-showcase-controls'>
        <ToggleGroup
          className='linksub-artwork-picker'
          aria-label={t('Homepage artwork')}
          spacing={1}
          value={[artwork]}
          onValueChange={([next]) => {
            if (!next || !Object.hasOwn(posters, next)) return
            setSwitched(true)
            setArtwork(next as Character)
            writeThemePreference(THEME_STORAGE_KEYS.artwork, next)
          }}
        >
          <ToggleGroupItem value='deepseek'>
            <img
              src={deepseekThumbnail}
              alt=''
              className='size-7 rounded-full'
            />{' '}
            {t('DeepSeek')}
          </ToggleGroupItem>
          <ToggleGroupItem value='gpt'>
            <img src={gptThumbnail} alt='' className='size-7 rounded-full' />{' '}
            {t('GPT')}
          </ToggleGroupItem>
          <ToggleGroupItem value='claude'>
            <img src={claudeThumbnail} alt='' className='size-7 rounded-full' />{' '}
            {t('Claude')}
          </ToggleGroupItem>
          <ToggleGroupItem value='gemini'>
            <img src={geminiThumbnail} alt='' className='size-7 rounded-full' />{' '}
            {t('Gemini')}
          </ToggleGroupItem>
        </ToggleGroup>
        <Button
          type='button'
          variant='ghost'
          size='sm'
          className='linksub-export-trigger'
          aria-label={t('Export Code')}
          title={t('Export 3D Character Code')}
          onClick={() => setExportOpen(true)}
        >
          <Code2 className='size-4' aria-hidden='true' />
          <span>{t('Export Code')}</span>
        </Button>
      </div>
      {exportOpen && (
        <Suspense fallback={null}>
          <CharacterExportDialog
            open={exportOpen}
            onOpenChange={setExportOpen}
            character={artwork}
          />
        </Suspense>
      )}
    </div>
  )
}

type CharacterPlayback = Awaited<
  ReturnType<typeof import('./character').mountCharacter>
>

// Give the landing page and poster a paint before requesting Three.js.
function deferInitialCharacter(start: () => void) {
  let frame: number | undefined
  let idle: number | undefined
  let timer: number | undefined
  function schedule() {
    frame = requestAnimationFrame(() => {
      if (typeof window.requestIdleCallback === 'function') {
        idle = window.requestIdleCallback(start, { timeout: 2000 })
      } else {
        timer = window.setTimeout(start, 100)
      }
    })
  }
  if (document.readyState === 'complete') schedule()
  else window.addEventListener('load', schedule, { once: true })
  return () => {
    window.removeEventListener('load', schedule)
    if (frame !== undefined) cancelAnimationFrame(frame)
    if (idle !== undefined) window.cancelIdleCallback(idle)
    window.clearTimeout(timer)
  }
}

function CharacterViewer(props: {
  character: Character
  switched: boolean
  paused: boolean
}) {
  const { t } = useTranslation()
  const { character, switched } = props
  const entryX = character === 'deepseek' ? -16 : 16
  const label = {
    deepseek: t('DeepSeek 3D character'),
    gpt: t('GPT 3D character'),
    claude: t('Claude 3D character'),
    gemini: t('Gemini 3D character'),
  }[character]
  const canvas = useRef<HTMLCanvasElement>(null)
  const playback = useRef<CharacterPlayback>(undefined)
  const paused = useRef(props.paused)
  const drag = useRef({ x: 0, angle: 0 })
  const [angle, setAngle] = useState(0)
  const [posterSettled, setPosterSettled] = useState(false)
  const [model, setModel] = useState<'pending' | 'ready' | 'fallback'>(() =>
    typeof window !== 'undefined' && window.WebGL2RenderingContext
      ? 'pending'
      : 'fallback'
  )
  const canStart = switched || posterSettled
  const loading =
    switched &&
    (model === 'pending' || (model === 'fallback' && !posterSettled))
  const hint = t('Drag to rotate or use the arrow keys')

  useEffect(() => {
    paused.current = props.paused
    playback.current?.setPaused(props.paused)
  }, [props.paused])

  useEffect(() => {
    const element = canvas.current
    if (!element || !canStart || !window.WebGL2RenderingContext) return
    const controller = new AbortController()
    const signal = controller.signal
    const start = async () => {
      try {
        const { mountCharacter } = await import('./character')
        if (signal.aborted) return
        const player = await mountCharacter(element, signal, character, () =>
          setModel('ready')
        )
        if (signal.aborted) {
          player?.dispose()
          return
        }
        if (!player) {
          setModel('fallback')
          return
        }
        playback.current = player
        player.setPaused(paused.current)
      } catch {
        // Leave the poster in place if the bundle, model or renderer fails.
        if (!signal.aborted) setModel('fallback')
      }
    }
    let cancel: (() => void) | undefined
    if (switched) void start()
    else cancel = deferInitialCharacter(start)
    return () => {
      cancel?.()
      controller.abort()
      playback.current?.dispose()
      playback.current = undefined
    }
  }, [canStart, character, switched])

  function rotate(degrees: number) {
    const next = ((Math.round(degrees) % 360) + 360) % 360
    setAngle(next)
    playback.current?.rotate(next)
  }

  return (
    <motion.div
      className='linksub-character'
      initial={
        !switched || props.paused
          ? false
          : { opacity: 0, x: entryX, scale: 0.97 }
      }
      animate={{ opacity: 1, x: 0, scale: 1 }}
      transition={
        props.paused ? MOTION_TRANSITION.none : MOTION_TRANSITION.default
      }
    >
      <img
        src={posters[character]}
        alt={label}
        decoding='async'
        onLoad={() => setPosterSettled(true)}
        onError={() => setPosterSettled(true)}
        className='size-full object-contain'
      />
      <canvas
        className='linksub-live cursor-grab touch-pan-y rounded-2xl active:cursor-grabbing'
        ref={canvas}
        role='slider'
        aria-busy={loading}
        tabIndex={0}
        aria-label={label}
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
      {loading && (
        <span
          role='status'
          aria-label={label}
          className='linksub-character-loading pointer-events-none absolute right-1 bottom-1 inline-flex rounded-full px-3 py-1.5'
        >
          <LoadingState inline size='sm' message={t('Loading')} />
        </span>
      )}
      <Rotate3D
        className='text-muted-foreground pointer-events-none absolute right-2 bottom-2 size-5'
        aria-hidden='true'
      />
    </motion.div>
  )
}
