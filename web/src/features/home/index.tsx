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
import { Link } from '@tanstack/react-router'
import {
  ArrowRight,
  BookOpen,
  ChevronRight,
  CreditCard,
  ExternalLink,
  Info,
  MessageCircle,
  ShieldAlert,
  Users,
  Wallet,
} from 'lucide-react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'

import { CopyButton } from '@/components/copy-button'
import { PublicLayout } from '@/components/layout'
import { Footer } from '@/components/layout/components/footer'
import {
  ApiEcosystemMarquee,
  HeroMotionStage,
  MotionReveal,
  ScrollProgressBar,
  TiltSpotlightCard,
} from '@/components/linksub-motion'
import { Badge } from '@/components/ui/badge'
import { buttonVariants } from '@/components/ui/button'
import { TooltipProvider } from '@/components/ui/tooltip'
import { cn } from '@/lib/utils'
import { useAuthStore } from '@/stores/auth-store'

const LINKSUB_LINKS = {
  docs: 'https://docs.linksub.fun/',
  shopNoFee: 'https://catfk.com/shop/7WX96HH0',
  shopWithFee: 'https://wzyp.cn/shop/BZ43XQTY',
  qqGroupJoin: 'https://qm.qq.com/q/ZsdaouHBGU',
} as const

const LINKSUB_QQ_GROUP = '1070317601'
const BRAND_HIGHLIGHT = 'linksub.fun API'

export function Home() {
  const { t } = useTranslation()
  const user = useAuthStore((state) => state.auth.user)
  const walletTarget = user ? '/wallet' : '/sign-in'
  const [paused, setPaused] = useState(false)
  const togglePaused = () => setPaused((prev) => !prev)

  const heroTitle = t('Welcome to linksub.fun API')
  const brandIndex = heroTitle.indexOf(BRAND_HIGHLIGHT)

  const usageSteps = [
    {
      number: '01',
      title: t('Enter the purchase page'),
      description: t(
        'Click Buy Code Now above to open the card shop purchase page.'
      ),
    },
    {
      number: '02',
      title: t('Complete payment for your code'),
      description: t(
        'Select your preferred top-up package and complete payment to receive your code.'
      ),
    },
    {
      number: '03',
      title: t('Sign in to your linksub.fun account'),
      description: t('Sign in to your linksub.fun account on this site.'),
    },
    {
      number: '04',
      title: t('Click Console in the top navigation bar'),
      description: t(
        'After signing in, click Console in the top navigation bar.'
      ),
    },
    {
      number: '05',
      title: t('Find and open Wallet'),
      description: t('Inside Console, locate and open Wallet.'),
    },
    {
      number: '06',
      title: t('Submit your code to top up'),
      description: t(
        'Find the redemption code input in Wallet, enter your code, and submit to credit your quota.'
      ),
    },
  ]

  const redemptionPathSteps = [
    t('Sign in first'),
    t('Click Console in top nav'),
    t('Open Wallet'),
    t('Enter code & redeem'),
  ]

  return (
    <PublicLayout showMainContainer={false}>
      <ScrollProgressBar />
      <TooltipProvider>
        <main className='w-full overflow-x-clip'>
          {/* Band 1: Full-Bleed Interactive Canvas Hero + 3D Tilt Recharge Command Panel */}
          <section
            aria-labelledby='home-hero-heading'
            className='relative isolate w-full pt-24 pb-16 sm:pt-28 sm:pb-20 lg:pt-32 lg:pb-24'
          >
            <HeroMotionStage accent='info' paused={paused} />

            <div className='mx-auto grid w-full max-w-[1400px] grid-cols-1 items-center gap-10 px-6 sm:px-8 lg:grid-cols-12 lg:gap-12 lg:px-12'>
              {/* Left Column: Choreographed Editorial Hero + Setup Tutorials Bar */}
              <div className='flex flex-col items-start text-left lg:col-span-6'>
                <div
                  className='landing-animate-fade-up border-primary/25 bg-primary/10 text-primary mb-6 inline-flex items-center gap-2 rounded-full border px-3.5 py-1 text-xs font-semibold tracking-wider uppercase shadow-xs backdrop-blur-sm'
                  style={{ animationDelay: '0ms' }}
                >
                  <span className='relative flex size-2'>
                    <span className='bg-primary absolute inline-flex h-full w-full animate-ping rounded-full opacity-75' />
                    <span className='bg-primary relative inline-flex size-2 rounded-full' />
                  </span>
                  <span>LINKSUB.FUN API</span>
                </div>

                <h1
                  id='home-hero-heading'
                  className='landing-animate-fade-up text-foreground text-4xl leading-[1.12] font-bold tracking-tight text-balance sm:text-5xl xl:text-[3.5rem]'
                  style={{ animationDelay: '70ms' }}
                >
                  {brandIndex >= 0 ? (
                    <>
                      {heroTitle.slice(0, brandIndex)}
                      <span className='landing-title-gradient'>
                        {BRAND_HIGHLIGHT}
                      </span>
                      {heroTitle.slice(brandIndex + BRAND_HIGHLIGHT.length)}
                    </>
                  ) : (
                    heroTitle
                  )}
                </h1>

                <p
                  className='landing-animate-fade-up text-muted-foreground mt-5 max-w-xl text-base leading-relaxed text-pretty sm:text-lg'
                  style={{ animationDelay: '140ms' }}
                >
                  {t(
                    'Thank you for your support! Convenient top-up and redemption code purchasing services are available here.'
                  )}
                </p>

                {/* Primary Actions */}
                <div
                  className='landing-animate-fade-up mt-8 flex flex-wrap items-center gap-3'
                  style={{ animationDelay: '210ms' }}
                >
                  <a
                    href={LINKSUB_LINKS.docs}
                    target='_blank'
                    rel='noopener noreferrer'
                    className={cn(
                      buttonVariants({ size: 'lg' }),
                      'landing-btn-shine group h-11 gap-2 rounded-xl px-6 text-sm font-semibold shadow-md transition-transform duration-200 hover:-translate-y-0.5 hover:shadow-lg'
                    )}
                  >
                    <BookOpen className='size-4' aria-hidden='true' />
                    <span>{t('Setup Tutorials')}</span>
                    <ArrowRight
                      className='size-4 transition-transform duration-200 group-hover:translate-x-1'
                      aria-hidden='true'
                    />
                  </a>

                  <Link
                    to={walletTarget}
                    className={cn(
                      buttonVariants({ variant: 'outline', size: 'lg' }),
                      'group bg-background/70 hover:border-primary/45 h-11 gap-2 rounded-xl px-5 text-sm font-medium backdrop-blur-sm transition-all duration-200 hover:-translate-y-0.5'
                    )}
                  >
                    <Wallet
                      className='size-4 transition-transform duration-200 group-hover:scale-110'
                      aria-hidden='true'
                    />
                    <span>{t('Go to Wallet')}</span>
                  </Link>
                </div>

                {/* Inline Setup Tutorials Highlight Panel */}
                <div
                  className='landing-animate-fade-up landing-card-lift group border-border/70 bg-card/75 hover:border-primary/45 mt-10 flex w-full items-center justify-between gap-4 rounded-2xl border px-5 py-4 backdrop-blur-md'
                  style={{ animationDelay: '280ms' }}
                >
                  <div className='flex min-w-0 items-center gap-3.5'>
                    <div className='bg-primary/12 text-primary group-hover:bg-primary group-hover:text-primary-foreground flex size-10 shrink-0 items-center justify-center rounded-xl transition-all duration-200 group-hover:scale-105'>
                      <BookOpen className='size-5' aria-hidden='true' />
                    </div>
                    <div className='min-w-0'>
                      <h2 className='text-foreground text-sm font-semibold sm:text-base'>
                        {t('Text Setup Tutorials for Various Apps')}
                      </h2>
                      <p className='text-muted-foreground mt-0.5 text-xs sm:text-sm'>
                        {t(
                          'Step-by-step configuration guides for popular AI clients and tools.'
                        )}
                      </p>
                    </div>
                  </div>
                  <a
                    href={LINKSUB_LINKS.docs}
                    target='_blank'
                    rel='noopener noreferrer'
                    className='text-primary hover:text-primary/80 inline-flex shrink-0 items-center gap-1 text-sm font-semibold transition-colors'
                    aria-label={t('Text Setup Tutorials for Various Apps')}
                  >
                    <span>{t('Open')}</span>
                    <ExternalLink
                      className='size-3.5 transition-transform duration-200 group-hover:translate-x-0.5 group-hover:-translate-y-0.5'
                      aria-hidden='true'
                    />
                  </a>
                </div>
              </div>

              {/* Right Column: 3D Spring Tilt + Spotlight + Traveling Border Recharge Panel */}
              <div
                className='landing-animate-scale-in lg:col-span-6'
                style={{ animationDelay: '120ms' }}
              >
                <TiltSpotlightCard
                  asSection
                  ariaLabelledBy='home-recharge-heading'
                  maxTilt={4.5}
                  className='border-border/80 bg-card/85 rounded-3xl border p-6 shadow-2xl backdrop-blur-xl sm:p-8 dark:border-white/10 dark:bg-gradient-to-br dark:from-[#111827]/95 dark:to-[#1e293b]/90'
                >
                  <div className='mb-6 flex items-center gap-3'>
                    <div className='bg-primary/15 text-primary flex size-10 shrink-0 items-center justify-center rounded-xl'>
                      <CreditCard className='size-5' aria-hidden='true' />
                    </div>
                    <div>
                      <h2
                        id='home-recharge-heading'
                        className='text-foreground text-xl font-bold tracking-tight'
                      >
                        {t('Top-up Entrance')}
                      </h2>
                      <p className='text-muted-foreground text-sm'>
                        {t(
                          'Click a button below to purchase a redemption code:'
                        )}
                      </p>
                    </div>
                  </div>

                  {/* Two Shop Channels */}
                  <div className='grid grid-cols-1 gap-4 sm:grid-cols-2'>
                    {/* Zero-fee recommended */}
                    <div className='landing-card-lift border-primary/45 bg-primary/[0.08] relative flex min-w-0 flex-col justify-between gap-4 overflow-hidden rounded-2xl border p-5'>
                      <span
                        aria-hidden='true'
                        className='auto-group-flow-border auto-group-flow-border-subtle pointer-events-none absolute inset-0'
                      />
                      <div className='relative z-10 space-y-2'>
                        <Badge className='bg-primary text-primary-foreground rounded-full px-2.5 py-0.5 text-[11px] font-semibold'>
                          {t('Recommended · 0% Fee')}
                        </Badge>
                        <h3 className='text-foreground text-base font-semibold'>
                          {t('Buy Code (No Fee)')}
                        </h3>
                        <p className='text-muted-foreground text-xs leading-relaxed'>
                          {t(
                            'Zero handling fee channel with automatic code delivery after payment.'
                          )}
                        </p>
                      </div>
                      <a
                        href={LINKSUB_LINKS.shopNoFee}
                        target='_blank'
                        rel='noopener noreferrer'
                        className={cn(
                          buttonVariants({ size: 'lg' }),
                          'landing-btn-shine group relative z-10 h-10 w-full justify-center gap-1.5 rounded-xl text-xs font-semibold sm:text-sm'
                        )}
                      >
                        <span>{t('Buy Code Now (No Fee)')}</span>
                        <ArrowRight
                          className='size-4 shrink-0 transition-transform duration-200 group-hover:translate-x-1'
                          aria-hidden='true'
                        />
                      </a>
                    </div>

                    {/* 3% fee channel */}
                    <div className='landing-card-lift border-border/80 bg-background/50 hover:border-border flex min-w-0 flex-col justify-between gap-4 rounded-2xl border p-5 dark:border-white/10 dark:bg-white/[0.04]'>
                      <div className='space-y-2'>
                        <Badge
                          variant='outline'
                          className='rounded-full px-2.5 py-0.5 text-[11px]'
                        >
                          {t('3% Fee')}
                        </Badge>
                        <h3 className='text-foreground text-base font-semibold'>
                          {t('Buy Code (3% Fee)')}
                        </h3>
                        <p className='text-muted-foreground text-xs leading-relaxed'>
                          {t(
                            'Alternative card shop with a 3% platform service fee.'
                          )}
                        </p>
                      </div>
                      <a
                        href={LINKSUB_LINKS.shopWithFee}
                        target='_blank'
                        rel='noopener noreferrer'
                        className={cn(
                          buttonVariants({ variant: 'outline', size: 'lg' }),
                          'group h-10 w-full justify-center gap-1.5 rounded-xl text-xs font-semibold sm:text-sm'
                        )}
                      >
                        <span>{t('Buy Code Now (3% Fee)')}</span>
                        <ArrowRight
                          className='size-4 shrink-0 transition-transform duration-200 group-hover:translate-x-1'
                          aria-hidden='true'
                        />
                      </a>
                    </div>
                  </div>

                  {/* Redemption & Zero-fee Group Notice */}
                  <div className='border-info/30 bg-info/[0.08] mt-5 flex items-start gap-3 rounded-2xl border px-4 py-3.5 text-sm'>
                    <Info
                      className='text-info mt-0.5 size-4 shrink-0'
                      aria-hidden='true'
                    />
                    <div className='space-y-1.5 leading-relaxed'>
                      <p className='text-foreground font-medium'>
                        {t(
                          'After purchasing a code, sign in to linksub.fun and go to Console → Wallet in the top navigation bar to redeem it so your quota is credited.'
                        )}
                      </p>
                      <p className='text-muted-foreground flex flex-wrap items-center gap-x-1.5 gap-y-1 text-xs sm:text-sm'>
                        <span>
                          {t(
                            'If you want to avoid handling fees, join our QQ group and contact an admin to top up:'
                          )}
                        </span>
                        <a
                          href={LINKSUB_LINKS.qqGroupJoin}
                          target='_blank'
                          rel='noopener noreferrer'
                          className='text-primary inline-flex items-center gap-1 font-semibold underline underline-offset-4'
                        >
                          <span>
                            {t('Click here to join QQ Group (1070317601)')}
                          </span>
                          <ExternalLink
                            className='size-3.5'
                            aria-hidden='true'
                          />
                        </a>
                      </p>
                    </div>
                  </div>
                </TiltSpotlightCard>
              </div>
            </div>
          </section>

          {/* Animated AI Model Ecosystem Marquee Ribbon */}
          <ApiEcosystemMarquee paused={paused} onTogglePause={togglePaused} />

          {/* Band 2: Full-Bleed Usage Guide + Xianyu Notice + Animated Energy Redemption Path */}
          <section
            aria-labelledby='home-guide-heading'
            className='bg-muted/20 w-full py-16 sm:py-20 lg:py-24'
          >
            <div className='mx-auto flex w-full max-w-[1400px] flex-col gap-10 px-6 sm:px-8 lg:px-12'>
              {/* Section Header */}
              <MotionReveal className='flex flex-col justify-between gap-4 md:flex-row md:items-end'>
                <div>
                  <p className='text-primary mb-2 text-xs font-semibold tracking-widest uppercase'>
                    USAGE GUIDE
                  </p>
                  <h2
                    id='home-guide-heading'
                    className='text-foreground text-2xl font-bold tracking-tight sm:text-3xl'
                  >
                    {t('Usage Guide')}
                  </h2>
                </div>
                <p className='text-muted-foreground max-w-md text-sm sm:text-base'>
                  {t('Follow these 6 steps to purchase and redeem your quota.')}
                </p>
              </MotionReveal>

              {/* 6-Step Spring-Physics Staggered Grid */}
              <ol className='grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3 lg:gap-5'>
                {usageSteps.map((step, index) => (
                  <MotionReveal
                    key={step.number}
                    as='li'
                    delay={index * 0.065}
                    y={32}
                    className='landing-card-lift group border-border/70 bg-card/80 hover:border-primary/45 relative flex min-w-0 flex-col justify-between gap-3 overflow-hidden rounded-2xl border p-6'
                  >
                    {/* Animated expanding top energy accent bar on hover */}
                    <span
                      aria-hidden='true'
                      className='from-primary absolute inset-x-0 top-0 h-[2px] origin-left scale-x-0 bg-gradient-to-r via-sky-400 to-violet-500 transition-transform duration-300 ease-out group-hover:scale-x-100'
                    />
                    <div className='flex items-center justify-between gap-3'>
                      <span className='bg-primary/12 text-primary group-hover:bg-primary group-hover:text-primary-foreground inline-flex size-8 items-center justify-center rounded-lg font-mono text-xs font-bold transition-all duration-200 group-hover:scale-110'>
                        {step.number}
                      </span>
                      <span
                        aria-hidden='true'
                        className='text-muted-foreground/20 group-hover:text-primary/25 font-mono text-3xl font-bold transition-all duration-300 select-none group-hover:scale-110'
                      >
                        {step.number}
                      </span>
                    </div>
                    <div className='space-y-1.5'>
                      <h3 className='text-foreground text-base font-semibold'>
                        {step.title}
                      </h3>
                      <p className='text-muted-foreground text-sm leading-relaxed'>
                        {step.description}
                      </p>
                    </div>
                  </MotionReveal>
                ))}
              </ol>

              {/* Xianyu Buyers Full-Width Banner */}
              <MotionReveal delay={0.08} y={24}>
                <div
                  role='note'
                  className='border-warning/35 bg-warning/[0.08] flex flex-col items-start justify-between gap-3 rounded-2xl border px-6 py-4 sm:flex-row sm:items-center'
                >
                  <div className='flex items-start gap-3 sm:items-center'>
                    <ShieldAlert
                      className='text-warning mt-0.5 size-5 shrink-0 sm:mt-0'
                      aria-hidden='true'
                    />
                    <div className='space-y-0.5 text-sm leading-relaxed'>
                      <div className='text-foreground font-semibold'>
                        {t('Notice for Xianyu Buyers')}
                      </div>
                      <p className='text-muted-foreground'>
                        {t(
                          'Xianyu buyers: please check the Redemption Path below to redeem your quota step by step, and join the QQ group (1070317601) at the bottom of the page.'
                        )}
                      </p>
                    </div>
                  </div>
                </div>
              </MotionReveal>

              {/* Full-Width Animated SVG Fiber-Optic Redemption Path */}
              <MotionReveal delay={0.12} scale={0.96} y={26}>
                <div className='border-border/80 bg-card/85 relative overflow-hidden rounded-3xl border p-6 sm:p-8'>
                  <div className='mb-6 flex flex-wrap items-center justify-between gap-4'>
                    <div className='flex items-center gap-3'>
                      <div className='bg-primary/12 text-primary flex size-9 items-center justify-center rounded-xl'>
                        <Wallet className='size-4' aria-hidden='true' />
                      </div>
                      <h3 className='text-foreground text-lg font-bold sm:text-xl'>
                        {t('Quota Redemption Path')}
                      </h3>
                    </div>

                    <Link
                      to={walletTarget}
                      className={cn(
                        buttonVariants({ variant: 'outline', size: 'sm' }),
                        'group h-9 gap-1.5 rounded-xl px-4 text-xs font-semibold'
                      )}
                    >
                      <span>{t('Go to Wallet')}</span>
                      <ArrowRight
                        className='size-3.5 transition-transform duration-200 group-hover:translate-x-0.5'
                        aria-hidden='true'
                      />
                    </Link>
                  </div>

                  <div className='relative'>
                    {/* Animated SVG fiber-optic energy beam running behind all 4 steps on desktop */}
                    <svg
                      aria-hidden='true'
                      viewBox='0 0 1200 12'
                      preserveAspectRatio='none'
                      className='pointer-events-none absolute top-1/2 left-6 hidden h-3 w-[calc(100%-3rem)] -translate-y-1/2 lg:block'
                    >
                      <defs>
                        <linearGradient
                          id='home-path-beam-grad'
                          x1='0%'
                          y1='0%'
                          x2='100%'
                          y2='0%'
                        >
                          <stop
                            offset='0%'
                            stopColor='var(--primary)'
                            stopOpacity='0.2'
                          />
                          <stop
                            offset='50%'
                            stopColor='#38bdf8'
                            stopOpacity='0.95'
                          />
                          <stop
                            offset='100%'
                            stopColor='#818cf8'
                            stopOpacity='0.3'
                          />
                        </linearGradient>
                      </defs>
                      <line
                        x1='0'
                        y1='6'
                        x2='1200'
                        y2='6'
                        stroke='var(--border)'
                        strokeWidth='2'
                        strokeDasharray='6 6'
                      />
                      {!paused && (
                        <line
                          x1='0'
                          y1='6'
                          x2='1200'
                          y2='6'
                          stroke='url(#home-path-beam-grad)'
                          strokeWidth='3'
                          strokeLinecap='round'
                          strokeDasharray='36 124'
                          className='landing-beam-flow'
                        />
                      )}
                    </svg>

                    <div className='relative z-10 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4'>
                      {redemptionPathSteps.map((stepLabel, index) => (
                        <div
                          key={stepLabel}
                          className='landing-card-lift border-border/75 bg-background/90 hover:border-primary/50 relative flex items-center justify-between gap-3 rounded-2xl border px-4 py-4 backdrop-blur-sm'
                        >
                          <div className='flex min-w-0 items-center gap-3'>
                            <span
                              className={cn(
                                'bg-primary text-primary-foreground flex size-7 shrink-0 items-center justify-center rounded-full font-mono text-xs font-bold',
                                !paused && 'landing-step-beacon'
                              )}
                              style={{ animationDelay: `${index * 650}ms` }}
                            >
                              {index + 1}
                            </span>
                            <span className='text-foreground text-sm font-semibold'>
                              {stepLabel}
                            </span>
                          </div>
                          {index < redemptionPathSteps.length - 1 && (
                            <ChevronRight
                              className={cn(
                                'text-primary/70 hidden size-4 shrink-0 lg:block',
                                !paused && 'landing-flow-chevron'
                              )}
                              style={{ animationDelay: `${index * 280}ms` }}
                              aria-hidden='true'
                            />
                          )}
                        </div>
                      ))}
                    </div>
                  </div>
                </div>
              </MotionReveal>
            </div>
          </section>

          {/* Band 3: Full-Bleed Join QQ Group Banner */}
          <section
            aria-labelledby='home-qq-heading'
            className='border-border/50 relative isolate w-full overflow-hidden border-t py-16 sm:py-20 lg:py-24'
          >
            <div
              aria-hidden='true'
              className='pointer-events-none absolute inset-0 -z-10 overflow-hidden'
            >
              <div
                className={cn(
                  'absolute -right-24 -bottom-24 h-[26rem] w-[34rem] rounded-full opacity-25 blur-3xl dark:opacity-15',
                  !paused && 'landing-orb-b'
                )}
                style={{
                  background:
                    'radial-gradient(circle, color-mix(in oklch, var(--primary) 75%, transparent) 0%, transparent 72%)',
                }}
              />
              <div
                className={cn(
                  'absolute -top-20 -left-20 h-[22rem] w-[28rem] rounded-full opacity-20 blur-3xl dark:opacity-12',
                  !paused && 'landing-orb-a'
                )}
                style={{
                  background:
                    'radial-gradient(circle, color-mix(in oklch, var(--info) 65%, transparent) 0%, transparent 72%)',
                }}
              />
            </div>

            <div className='mx-auto grid w-full max-w-[1400px] grid-cols-1 items-center gap-8 px-6 sm:px-8 lg:grid-cols-12 lg:gap-12 lg:px-12'>
              {/* Left Copy */}
              <MotionReveal x={-28} y={0} className='space-y-4 lg:col-span-7'>
                <div className='text-info inline-flex items-center gap-2 text-xs font-semibold tracking-widest uppercase'>
                  <Users className='size-4' aria-hidden='true' />
                  <span>QQ COMMUNITY</span>
                </div>
                <h2
                  id='home-qq-heading'
                  className='text-foreground text-2xl font-bold tracking-tight sm:text-3xl lg:text-4xl'
                >
                  {t('Join QQ Group')}
                </h2>
                <p className='text-muted-foreground max-w-2xl text-base leading-relaxed sm:text-lg'>
                  {t(
                    'If you have usage questions, top-up inquiries, or need help, welcome to join our QQ group:'
                  )}
                </p>
                <p className='text-muted-foreground/90 border-border/70 border-l-2 pl-4 text-sm'>
                  {t(
                    'Please keep your redemption code safe. If you encounter any issues, please contact an admin in the QQ group.'
                  )}
                </p>
              </MotionReveal>

              {/* Right 3D Tilt Interactive Join Card */}
              <MotionReveal x={28} y={0} delay={0.08} className='lg:col-span-5'>
                <TiltSpotlightCard
                  subtleBorder
                  maxTilt={5.5}
                  className='border-border/80 bg-card/85 rounded-3xl border p-6 shadow-xl backdrop-blur-xl sm:p-7 dark:border-white/10 dark:bg-gradient-to-br dark:from-[#111827]/95 dark:to-[#1f2937]/90'
                >
                  <div className='flex flex-col gap-5'>
                    <div className='border-border/70 bg-background/60 flex items-center justify-between gap-4 rounded-2xl border px-5 py-4 dark:border-white/10 dark:bg-white/[0.04]'>
                      <div className='min-w-0'>
                        <div className='text-muted-foreground text-xs font-medium'>
                          {t('QQ Group Number')}
                        </div>
                        <div className='text-foreground font-mono text-3xl font-bold tracking-tight tabular-nums'>
                          {LINKSUB_QQ_GROUP}
                        </div>
                      </div>
                      <CopyButton
                        value={LINKSUB_QQ_GROUP}
                        variant='outline'
                        size='sm'
                        tooltip={t('Copy QQ group number')}
                        aria-label={t('Copy QQ group number')}
                      >
                        <span>{t('Copy')}</span>
                      </CopyButton>
                    </div>

                    <a
                      href={LINKSUB_LINKS.qqGroupJoin}
                      target='_blank'
                      rel='noopener noreferrer'
                      className={cn(
                        buttonVariants({ size: 'lg' }),
                        'landing-btn-shine group h-11 w-full justify-center gap-2 rounded-xl text-sm font-semibold'
                      )}
                    >
                      <MessageCircle className='size-4' aria-hidden='true' />
                      <span>
                        {t('Click here to join QQ Group (1070317601)')}
                      </span>
                      <ExternalLink
                        className='size-4 transition-transform duration-200 group-hover:translate-x-0.5 group-hover:-translate-y-0.5'
                        aria-hidden='true'
                      />
                    </a>
                  </div>
                </TiltSpotlightCard>
              </MotionReveal>
            </div>
          </section>
        </main>
      </TooltipProvider>
      <Footer />
    </PublicLayout>
  )
}
