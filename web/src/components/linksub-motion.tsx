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
import { Pause, Play } from 'lucide-react'
import {
  motion,
  useMotionTemplate,
  useMotionValue,
  useReducedMotion,
  useScroll,
  useSpring,
  useTransform,
} from 'motion/react'
import { useEffect, useRef, type PointerEvent, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'

import { getLobeIcon } from '@/lib/lobe-icon'
import { cn } from '@/lib/utils'

interface ParticleNode {
  x: number
  y: number
  vx: number
  vy: number
  radius: number
  hue: 'blue' | 'cyan' | 'indigo'
}

interface DataPacket {
  from: number
  to: number
  progress: number
  speed: number
}

const NODE_COLORS = {
  blue: {
    dark: 'rgba(96, 165, 250, 0.85)',
    light: 'rgba(37, 99, 235, 0.65)',
  },
  cyan: {
    dark: 'rgba(56, 189, 248, 0.85)',
    light: 'rgba(14, 165, 233, 0.65)',
  },
  indigo: {
    dark: 'rgba(129, 140, 248, 0.8)',
    light: 'rgba(79, 70, 229, 0.55)',
  },
} as const

const MODEL_ECOSYSTEM = [
  { icon: 'OpenAI', label: 'OpenAI' },
  { icon: 'Claude.Color', label: 'Claude' },
  { icon: 'Gemini.Color', label: 'Gemini' },
  { icon: 'DeepSeek.Color', label: 'DeepSeek' },
  { icon: 'Grok', label: 'Grok' },
  { icon: 'Qwen.Color', label: 'Qwen' },
  { icon: 'Mistral.Color', label: 'Mistral' },
  { icon: 'Moonshot', label: 'Moonshot' },
  { icon: 'Zhipu.Color', label: 'Zhipu' },
  { icon: 'Minimax.Color', label: 'MiniMax' },
] as const

const HORIZONTAL_METEORS = [
  { top: '18%', delay: '0s', duration: '6.2s' },
  { top: '46%', delay: '2.4s', duration: '7.4s' },
  { top: '76%', delay: '4.1s', duration: '6.8s' },
] as const

const VERTICAL_METEORS = [
  { left: '16%', delay: '1.1s', duration: '7.8s' },
  { left: '52%', delay: '3.6s', duration: '6.9s' },
  { left: '84%', delay: '0.5s', duration: '8.4s' },
] as const

/**
 * Spring-smoothed neon scroll progress indicator pinned to the top viewport edge.
 */
export function ScrollProgressBar() {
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

/**
 * Interactive 60fps Canvas neural API node constellation with mouse magnetic links
 * and glowing data packets traveling across live edges.
 */
export function NeuralMeshCanvas({
  className,
  paused = false,
}: {
  className?: string
  paused?: boolean
}) {
  const shouldReduce = useReducedMotion()
  const canvasRef = useRef<HTMLCanvasElement>(null)

  useEffect(() => {
    if (shouldReduce || paused) return
    const canvas = canvasRef.current
    if (!canvas) return
    const ctx = canvas.getContext('2d')
    if (!ctx) return

    let width = 0
    let height = 0
    let rafId = 0
    let nodes: ParticleNode[] = []
    let packets: DataPacket[] = []
    const pointer = { x: -9999, y: -9999, active: false }

    const initNodes = () => {
      const count = Math.min(
        64,
        Math.max(28, Math.floor((width * height) / 22000))
      )
      const hues: ParticleNode['hue'][] = ['blue', 'cyan', 'indigo']
      nodes = Array.from({ length: count }, (_, idx) => ({
        x: Math.random() * width,
        y: Math.random() * height,
        vx: (Math.random() - 0.5) * 0.42,
        vy: (Math.random() - 0.5) * 0.42,
        radius: 1.4 + Math.random() * 1.6,
        hue: hues[idx % hues.length],
      }))
      packets = []
    }

    const resize = () => {
      const rect = canvas.getBoundingClientRect()
      width = Math.max(1, rect.width)
      height = Math.max(1, rect.height)
      const dpr = Math.min(window.devicePixelRatio || 1, 2)
      canvas.width = Math.floor(width * dpr)
      canvas.height = Math.floor(height * dpr)
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
      initNodes()
    }

    const onPointerMove = (event: globalThis.PointerEvent) => {
      const rect = canvas.getBoundingClientRect()
      const x = event.clientX - rect.left
      const y = event.clientY - rect.top
      if (x >= 0 && y >= 0 && x <= rect.width && y <= rect.height) {
        pointer.x = x
        pointer.y = y
        pointer.active = true
      } else {
        pointer.active = false
      }
    }

    const onPointerLeave = () => {
      pointer.active = false
    }

    resize()
    window.addEventListener('resize', resize)
    window.addEventListener('pointermove', onPointerMove, { passive: true })
    window.addEventListener('pointerleave', onPointerLeave)

    const linkDist = 160
    const mouseDist = 210

    const draw = () => {
      if (document.hidden) {
        rafId = window.requestAnimationFrame(draw)
        return
      }

      const isDark = document.documentElement.classList.contains('dark')
      ctx.clearRect(0, 0, width, height)

      // Update node coordinates with subtle pointer interaction
      for (const node of nodes) {
        if (pointer.active) {
          const dx = pointer.x - node.x
          const dy = pointer.y - node.y
          const dist = Math.hypot(dx, dy)
          if (dist > 18 && dist < mouseDist) {
            const pull = ((mouseDist - dist) / mouseDist) * 0.015
            node.vx += (dx / dist) * pull
            node.vy += (dy / dist) * pull
          }
        }

        // Gentle speed cap for smooth drift
        const speed = Math.hypot(node.vx, node.vy)
        if (speed > 0.85) {
          node.vx = (node.vx / speed) * 0.85
          node.vy = (node.vy / speed) * 0.85
        }

        node.x += node.vx
        node.y += node.vy

        if (node.x < -12) node.x = width + 12
        if (node.x > width + 12) node.x = -12
        if (node.y < -12) node.y = height + 12
        if (node.y > height + 12) node.y = -12
      }

      // Draw proximity edges and seed occasional glowing data packets
      for (let i = 0; i < nodes.length; i++) {
        const a = nodes[i]
        for (let j = i + 1; j < nodes.length; j++) {
          const b = nodes[j]
          const dist = Math.hypot(a.x - b.x, a.y - b.y)
          if (dist < linkDist) {
            const alpha = (1 - dist / linkDist) * (isDark ? 0.24 : 0.16)
            ctx.strokeStyle = isDark
              ? `rgba(96, 165, 250, ${alpha.toFixed(3)})`
              : `rgba(37, 99, 235, ${alpha.toFixed(3)})`
            ctx.lineWidth = 1
            ctx.beginPath()
            ctx.moveTo(a.x, a.y)
            ctx.lineTo(b.x, b.y)
            ctx.stroke()

            if (packets.length < 14 && Math.random() < 0.0018) {
              packets.push({
                from: i,
                to: j,
                progress: 0,
                speed: 0.012 + Math.random() * 0.014,
              })
            }
          }
        }

        // Draw cursor energy tethers
        if (pointer.active) {
          const dist = Math.hypot(pointer.x - a.x, pointer.y - a.y)
          if (dist < mouseDist) {
            const alpha = (1 - dist / mouseDist) * (isDark ? 0.48 : 0.3)
            ctx.strokeStyle = isDark
              ? `rgba(56, 189, 248, ${alpha.toFixed(3)})`
              : `rgba(14, 165, 233, ${alpha.toFixed(3)})`
            ctx.lineWidth = 1.2
            ctx.beginPath()
            ctx.moveTo(a.x, a.y)
            ctx.lineTo(pointer.x, pointer.y)
            ctx.stroke()
          }
        }
      }

      // Draw traveling luminous data packets along active edges
      packets = packets.filter((packet) => {
        packet.progress += packet.speed
        if (packet.progress >= 1) return false
        const a = nodes[packet.from]
        const b = nodes[packet.to]
        if (!a || !b || Math.hypot(a.x - b.x, a.y - b.y) > linkDist * 1.25) {
          return false
        }
        const px = a.x + (b.x - a.x) * packet.progress
        const py = a.y + (b.y - a.y) * packet.progress
        const glow = ctx.createRadialGradient(px, py, 0, px, py, 7)
        glow.addColorStop(
          0,
          isDark ? 'rgba(125, 211, 252, 0.95)' : 'rgba(37, 99, 235, 0.85)'
        )
        glow.addColorStop(1, 'rgba(56, 189, 248, 0)')
        ctx.fillStyle = glow
        ctx.beginPath()
        ctx.arc(px, py, 7, 0, Math.PI * 2)
        ctx.fill()
        return true
      })

      // Draw luminous constellation nodes
      const themeMode = isDark ? 'dark' : 'light'
      for (const node of nodes) {
        ctx.fillStyle = NODE_COLORS[node.hue][themeMode]
        ctx.beginPath()
        ctx.arc(node.x, node.y, node.radius, 0, Math.PI * 2)
        ctx.fill()
      }

      rafId = window.requestAnimationFrame(draw)
    }

    rafId = window.requestAnimationFrame(draw)

    return () => {
      window.cancelAnimationFrame(rafId)
      window.removeEventListener('resize', resize)
      window.removeEventListener('pointermove', onPointerMove)
      window.removeEventListener('pointerleave', onPointerLeave)
    }
  }, [shouldReduce, paused])

  if (shouldReduce || paused) {
    return null
  }

  return (
    <canvas
      ref={canvasRef}
      aria-hidden='true'
      className={cn(
        'pointer-events-none absolute inset-0 -z-10 h-full w-full',
        className
      )}
    />
  )
}

/**
 * Full-bleed Hero visual stage combining scroll-parallax aurora orbs,
 * counter-rotating orbital rings, architectural grid, laser meteors, and neural canvas.
 */
export function HeroMotionStage({
  accent = 'info',
  paused = false,
}: {
  accent?: 'info' | 'success'
  paused?: boolean
}) {
  const shouldReduce = useReducedMotion()
  const { scrollY } = useScroll()
  const orbParallaxY = useTransform(scrollY, [0, 700], [0, 120])
  const ringParallaxY = useTransform(scrollY, [0, 700], [0, -70])

  const secondaryColor =
    accent === 'success'
      ? 'color-mix(in oklch, var(--success) 68%, transparent)'
      : 'color-mix(in oklch, var(--info) 75%, transparent)'

  return (
    <div
      aria-hidden='true'
      className='pointer-events-none absolute inset-0 -z-10 overflow-hidden'
    >
      {/* Scroll-parallax ambient aurora orbs */}
      <motion.div
        style={shouldReduce ? undefined : { y: orbParallaxY }}
        className='absolute inset-0'
      >
        <div
          className={cn(
            'absolute -top-28 -left-24 h-[36rem] w-[46rem] rounded-full opacity-40 blur-3xl dark:opacity-28',
            !paused && 'landing-orb-a'
          )}
          style={{
            background:
              'radial-gradient(circle, color-mix(in oklch, var(--primary) 82%, transparent) 0%, transparent 70%)',
          }}
        />
        <div
          className={cn(
            'absolute top-8 -right-24 h-[32rem] w-[42rem] rounded-full opacity-35 blur-3xl dark:opacity-22',
            !paused && 'landing-orb-b'
          )}
          style={{
            background: `radial-gradient(circle, ${secondaryColor} 0%, transparent 70%)`,
          }}
        />
      </motion.div>

      {/* Architectural fading grid */}
      <div className='absolute inset-0 bg-[linear-gradient(to_right,var(--border)_1px,transparent_1px),linear-gradient(to_bottom,var(--border)_1px,transparent_1px)] [mask-image:radial-gradient(ellipse_85%_75%_at_50%_25%,black_28%,transparent_100%)] bg-[size:4rem_4rem] opacity-30 dark:opacity-[0.14]' />

      {/* Counter-rotating orbital rings */}
      {!shouldReduce && !paused && (
        <motion.div
          style={{ y: ringParallaxY }}
          className='absolute inset-0 flex items-center justify-center'
        >
          <div className='landing-orbit-cw border-primary/15 absolute size-[42rem] rounded-full border border-dashed' />
          <div className='landing-orbit-ccw border-info/15 absolute size-[56rem] rounded-full border border-dotted' />
        </motion.div>
      )}

      {/* Shooting laser meteor beams racing across grid lines */}
      {!shouldReduce && !paused && (
        <div className='absolute inset-0 overflow-hidden'>
          {HORIZONTAL_METEORS.map((m) => (
            <span
              key={m.top}
              className='landing-meteor-x absolute left-0 h-px w-44 bg-gradient-to-r from-transparent via-sky-400/80 to-transparent shadow-[0_0_8px_rgba(56,189,248,0.7)]'
              style={{
                top: m.top,
                animationDelay: m.delay,
                animationDuration: m.duration,
              }}
            />
          ))}
          {VERTICAL_METEORS.map((m) => (
            <span
              key={m.left}
              className='landing-meteor-y absolute top-0 h-36 w-px bg-gradient-to-b from-transparent via-blue-400/70 to-transparent shadow-[0_0_8px_rgba(96,165,250,0.6)]'
              style={{
                left: m.left,
                animationDelay: m.delay,
                animationDuration: m.duration,
              }}
            />
          ))}
        </div>
      )}

      {/* Interactive neural particle mesh */}
      <NeuralMeshCanvas paused={paused} />
    </div>
  )
}

interface TiltSpotlightCardProps {
  children: ReactNode
  className?: string
  subtleBorder?: boolean
  maxTilt?: number
  ariaLabelledBy?: string
  asSection?: boolean
}

/**
 * 3D spring-physics tilt panel with pointer-following specular glare
 * and rotating conic light-beam border.
 */
export function TiltSpotlightCard({
  children,
  className,
  subtleBorder = false,
  maxTilt = 5,
  ariaLabelledBy,
  asSection = false,
}: TiltSpotlightCardProps) {
  const shouldReduce = useReducedMotion()
  const rawRotateX = useMotionValue(0)
  const rawRotateY = useMotionValue(0)
  const mouseX = useMotionValue(0)
  const mouseY = useMotionValue(0)
  const glareOpacity = useMotionValue(0)

  const rotateX = useSpring(rawRotateX, { stiffness: 220, damping: 24 })
  const rotateY = useSpring(rawRotateY, { stiffness: 220, damping: 24 })
  const smoothGlare = useSpring(glareOpacity, { stiffness: 200, damping: 26 })

  const spotlightBg = useMotionTemplate`radial-gradient(520px circle at ${mouseX}px ${mouseY}px, color-mix(in oklch, var(--primary) 20%, transparent), transparent 68%)`

  const handlePointerMove = (event: PointerEvent<HTMLElement>) => {
    if (shouldReduce) return
    const rect = event.currentTarget.getBoundingClientRect()
    const px = event.clientX - rect.left
    const py = event.clientY - rect.top
    mouseX.set(px)
    mouseY.set(py)
    const nx = (px / rect.width - 0.5) * 2
    const ny = (py / rect.height - 0.5) * 2
    rawRotateY.set(nx * maxTilt)
    rawRotateX.set(-ny * maxTilt)
    glareOpacity.set(1)
  }

  const handlePointerLeave = () => {
    rawRotateX.set(0)
    rawRotateY.set(0)
    glareOpacity.set(0)
  }

  const content = (
    <>
      <span
        aria-hidden='true'
        className={cn(
          'auto-group-flow-border pointer-events-none absolute inset-0',
          subtleBorder && 'auto-group-flow-border-subtle'
        )}
      />
      {!shouldReduce && (
        <motion.span
          aria-hidden='true'
          style={{
            background: spotlightBg,
            opacity: smoothGlare,
          }}
          className='pointer-events-none absolute inset-0 rounded-[inherit]'
        />
      )}
      <div className='relative z-10 h-full'>{children}</div>
    </>
  )

  if (shouldReduce) {
    if (asSection) {
      return (
        <section
          aria-labelledby={ariaLabelledBy}
          className={cn('relative overflow-hidden', className)}
        >
          {content}
        </section>
      )
    }
    return (
      <div className={cn('relative overflow-hidden', className)}>{content}</div>
    )
  }

  const MotionTag = asSection ? motion.section : motion.div

  return (
    <div style={{ perspective: 1100 }} className='h-full'>
      <MotionTag
        aria-labelledby={ariaLabelledBy}
        onPointerMove={handlePointerMove}
        onPointerLeave={handlePointerLeave}
        style={{
          rotateX,
          rotateY,
          transformStyle: 'preserve-3d',
        }}
        className={cn(
          'relative h-full overflow-hidden will-change-transform',
          className
        )}
      >
        {content}
      </MotionTag>
    </div>
  )
}

interface MotionRevealProps {
  children: ReactNode
  className?: string
  delay?: number
  y?: number
  x?: number
  scale?: number
  as?: 'div' | 'li'
}

/**
 * Spring-physics scroll-triggered reveal with zero opacity traps under reduced motion.
 */
export function MotionReveal({
  children,
  className,
  delay = 0,
  y = 28,
  x = 0,
  scale = 0.97,
  as = 'div',
}: MotionRevealProps) {
  const shouldReduce = useReducedMotion()

  if (shouldReduce) {
    const StaticTag = as
    return <StaticTag className={className}>{children}</StaticTag>
  }

  const MotionTag = as === 'li' ? motion.li : motion.div

  return (
    <MotionTag
      initial={{ opacity: 0, y, x, scale }}
      whileInView={{ opacity: 1, y: 0, x: 0, scale: 1 }}
      viewport={{ once: true, amount: 0.14 }}
      transition={{
        type: 'spring',
        stiffness: 130,
        damping: 20,
        mass: 0.85,
        delay,
      }}
      className={className}
    >
      {children}
    </MotionTag>
  )
}

/**
 * Full-bleed edge-faded AI model ecosystem marquee with hover-pause and explicit Pause/Play control.
 */
export function ApiEcosystemMarquee({
  paused,
  onTogglePause,
}: {
  paused: boolean
  onTogglePause: () => void
}) {
  const { t } = useTranslation()
  const shouldReduce = useReducedMotion()

  const marqueeGroups = [
    { prefix: 'primary', hidden: false },
    { prefix: 'clone', hidden: true },
  ] as const

  return (
    <div
      data-paused={paused || shouldReduce ? 'true' : 'false'}
      className='landing-marquee-root border-border/50 bg-background/60 relative w-full overflow-hidden border-y py-4 backdrop-blur-md'
    >
      <div className='mx-auto flex w-full max-w-[1400px] items-center gap-4 px-6 sm:px-8 lg:px-12'>
        <div
          className='relative min-w-0 flex-1 overflow-hidden'
          style={{
            maskImage:
              'linear-gradient(to right, transparent 0%, black 7%, black 93%, transparent 100%)',
            WebkitMaskImage:
              'linear-gradient(to right, transparent 0%, black 7%, black 93%, transparent 100%)',
          }}
        >
          <div className='landing-marquee-track gap-3'>
            {marqueeGroups.map((group) =>
              MODEL_ECOSYSTEM.map((item) => (
                <div
                  key={`${group.prefix}-${item.label}`}
                  aria-hidden={group.hidden}
                  className='border-border/70 bg-card/70 hover:border-primary/40 flex shrink-0 items-center gap-2.5 rounded-full border px-4 py-1.5 text-xs font-medium shadow-2xs transition-colors'
                >
                  <span className='flex size-4 items-center justify-center'>
                    {getLobeIcon(item.icon, 16)}
                  </span>
                  <span className='text-foreground/90 whitespace-nowrap'>
                    {item.label}
                  </span>
                </div>
              ))
            )}
          </div>
        </div>

        {!shouldReduce && (
          <button
            type='button'
            onClick={onTogglePause}
            aria-label={paused ? t('Resume animation') : t('Pause animation')}
            title={paused ? t('Resume animation') : t('Pause animation')}
            className='border-border/70 bg-card/80 text-muted-foreground hover:border-primary/40 hover:text-foreground inline-flex size-8 shrink-0 items-center justify-center rounded-full border transition-colors'
          >
            {paused ? (
              <Play className='size-3.5' aria-hidden='true' />
            ) : (
              <Pause className='size-3.5' aria-hidden='true' />
            )}
          </button>
        )}
      </div>
    </div>
  )
}
