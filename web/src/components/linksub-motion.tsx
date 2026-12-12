import Claude from '@lobehub/icons/es/Claude/components/Color'
import DeepSeek from '@lobehub/icons/es/DeepSeek/components/Color'
import Gemini from '@lobehub/icons/es/Gemini/components/Color'
import Grok from '@lobehub/icons/es/Grok/components/Mono'
import Minimax from '@lobehub/icons/es/Minimax/components/Color'
import Mistral from '@lobehub/icons/es/Mistral/components/Color'
import Moonshot from '@lobehub/icons/es/Moonshot/components/Mono'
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
import OpenAI from '@lobehub/icons/es/OpenAI/components/Mono'
import Qwen from '@lobehub/icons/es/Qwen/components/Color'
import Zhipu from '@lobehub/icons/es/Zhipu/components/Color'
import { AudioLines, Play } from 'lucide-react'
import { motion, useReducedMotion, useScroll, useSpring } from 'motion/react'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'

import core from '@/assets/linksub/core.webp'
import glassDark from '@/assets/linksub/glass-dark.webp'
import glassLight from '@/assets/linksub/glass.webp'
import { PublicLayout } from '@/components/layout'
import { Footer } from '@/components/layout/components/footer'
import { GlassShowcase } from '@/components/linksub/glass-showcase'
import { Button } from '@/components/ui/button'
import { TooltipProvider } from '@/components/ui/tooltip'
import { useThemeCustomization } from '@/context/theme-customization-provider'
import { useTheme } from '@/context/theme-provider'

const MODEL_ECOSYSTEM = [
  { Icon: OpenAI, label: 'OpenAI' },
  { Icon: Claude, label: 'Claude' },
  { Icon: Gemini, label: 'Gemini' },
  { Icon: DeepSeek, label: 'DeepSeek' },
  { Icon: Grok, label: 'Grok' },
  { Icon: Qwen, label: 'Qwen' },
  { Icon: Mistral, label: 'Mistral' },
  { Icon: Moonshot, label: 'Moonshot' },
  { Icon: Zhipu, label: 'Zhipu' },
  { Icon: Minimax, label: 'MiniMax' },
] as const

function ScrollProgressBar() {
  const shouldReduce = useReducedMotion()
  const { scrollYProgress } = useScroll()
  const scaleX = useSpring(scrollYProgress, {
    stiffness: 180,
    damping: 28,
    restDelta: 0.001,
  })

  if (shouldReduce) {
    return null
  }

  return (
    <motion.div
      aria-hidden='true'
      style={{ scaleX }}
      className='pointer-events-none fixed inset-x-0 top-0 z-60 h-[2.5px] origin-left bg-gradient-to-r from-blue-500 via-cyan-400 to-violet-500 shadow-[0_0_12px_rgba(56,189,248,0.65)]'
    />
  )
}

export function LinkSubLanding(props: {
  intro: ReactNode
  actions?: ReactNode
  children: ReactNode
}) {
  const { t } = useTranslation()
  const { customization } = useThemeCustomization()
  const isGlass = customization.preset === 'liquid-glass'
  const [paused, setPaused] = useState(false)
  const shouldReduce = useReducedMotion()
  const toggleLabel = paused ? t('Resume animation') : t('Pause animation')
  const [provider, setProvider] = useState('')
  const stage = (
    <HeroMotionStage isGlass={isGlass} paused={paused || !!shouldReduce} />
  )
  const animationToggle = !shouldReduce && (
    <Button
      variant='ghost'
      size='icon'
      aria-label={toggleLabel}
      title={toggleLabel}
      onClick={() => setPaused((value) => !value)}
    >
      {paused ? (
        <Play aria-hidden='true' />
      ) : (
        <AudioLines className='size-5' aria-hidden='true' />
      )}
    </Button>
  )

  return (
    <PublicLayout
      className='linksub-landing'
      showMainContainer={false}
      headerProps={{ rightContent: animationToggle }}
    >
      <ScrollProgressBar />
      <TooltipProvider>
        <main>
          <div className='linksub-sky' data-paused={paused || !!shouldReduce}>
            <section
              className='linksub-wrap linksub-hero'
              aria-labelledby='landing-title'
            >
              <div className='linksub-intro'>{props.intro}</div>
              {isGlass ? (
                <GlassShowcase paused={paused || !!shouldReduce}>
                  {stage}
                </GlassShowcase>
              ) : (
                stage
              )}
              {props.actions}
              <div className='linksub-coordinates' aria-hidden='true'>
                <span>LS–01</span> / {provider || 'SINGULARITY'}
              </div>
            </section>
            <div
              className='linksub-wrap linksub-providers'
              onPointerLeave={() => setProvider('')}
            >
              {MODEL_ECOSYSTEM.map((item) => (
                <span
                  key={item.label}
                  className='linksub-provider'
                  onPointerEnter={() => setProvider(item.label)}
                >
                  <item.Icon size={32} aria-hidden='true' />
                  {item.label}
                </span>
              ))}
            </div>
          </div>
          {props.children}
        </main>
      </TooltipProvider>
      <Footer className='linksub-footer' />
    </PublicLayout>
  )
}

function HeroMotionStage(props: { paused: boolean; isGlass: boolean }) {
  const { resolvedTheme } = useTheme()
  const isGlass = props.isGlass
  const glass = resolvedTheme === 'dark' ? glassDark : glassLight
  const canvas = useRef<HTMLCanvasElement>(null)

  useEffect(() => {
    if (isGlass) return
    const stars = canvas.current?.getContext('2d')
    if (!stars) return
    // A single transparent texture moves with the scene, without a per-frame redraw.
    stars.clearRect(0, 0, 1600, 850)
    stars.fillStyle = '#d8ddff'
    for (let i = 0; i < 1250; i++) {
      stars.globalAlpha = Math.random() * 0.5
      stars.beginPath()
      stars.arc(
        Math.random() * 1600,
        Math.random() * 850,
        0.3 + Math.random() ** 4,
        0,
        2 * Math.PI
      )
      stars.fill()
    }
  }, [isGlass])

  const liveCanvas = useRef<HTMLCanvasElement>(null)
  const playback =
    useRef<ReturnType<typeof import('./linksub/scene').mountScene>>(undefined)
  const paused = useRef(props.paused)
  const reduced = useReducedMotion()
  const darkGlass = isGlass && resolvedTheme === 'dark'

  useEffect(() => {
    paused.current = props.paused
    playback.current?.setPaused(props.paused)
  }, [props.paused])

  useEffect(() => {
    const element = liveCanvas.current
    if (!element || reduced || !window.WebGL2RenderingContext) return
    let active = true
    void import('./linksub/scene')
      .then(({ mountScene }) => {
        if (!active) return
        playback.current = mountScene(element, isGlass, darkGlass)
        playback.current?.setPaused(paused.current)
      })
      .catch(() => {
        // Keep the poster visible if WebGL or the lazy scene bundle is unavailable.
        delete element.dataset.ready
      })
    return () => {
      active = false
      playback.current?.dispose()
      playback.current = undefined
    }
  }, [isGlass, darkGlass, reduced])

  return (
    <div className='linksub-stage' aria-hidden='true'>
      <div className='linksub-core'>
        <img src={isGlass ? glass : core} alt='' fetchPriority='high' />
        {!reduced && <canvas className='linksub-live' ref={liveCanvas} />}
      </div>
      {!isGlass && <canvas ref={canvas} width={1600} height={850} />}
    </div>
  )
}
