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
import {
  ArrowRight,
  CreditCard,
  ExternalLink,
  Headphones,
  MessageCircle,
  ShieldCheck,
  Sparkles,
  Users,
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

const ABOUT_LINKS = {
  shopNoFee: 'https://catfk.com/shop/7WX96HH0',
  shopWithFee: 'https://wzyp.cn/shop/BZ43XQTY',
  qqGroupJoin: 'https://qm.qq.com/q/ZsdaouHBGU',
} as const

const ABOUT_CONTACTS = {
  qqGroup: '1070317601',
  wechat: 'linksub_fun',
  supportQQ: '1692732088',
} as const

export function About() {
  const { t } = useTranslation()
  const [paused, setPaused] = useState(false)
  const togglePaused = () => setPaused((prev) => !prev)

  return (
    <PublicLayout showMainContainer={false}>
      <ScrollProgressBar />
      <TooltipProvider>
        <main className='w-full overflow-x-clip'>
          {/* Band 1: Full-Bleed Interactive Canvas Hero + 3D Tilt Card Recharge Panel */}
          <section
            aria-labelledby='about-hero-heading'
            className='relative isolate w-full pt-24 pb-16 sm:pt-28 sm:pb-20 lg:pt-32 lg:pb-24'
          >
            <HeroMotionStage accent='success' paused={paused} />

            <div className='mx-auto grid w-full max-w-[1400px] grid-cols-1 items-center gap-10 px-6 sm:px-8 lg:grid-cols-12 lg:gap-12 lg:px-12'>
              {/* Left Column: Open Brand & Guarantee Editorial */}
              <div className='flex flex-col items-start text-left lg:col-span-5'>
                <Badge
                  className='landing-animate-fade-up bg-primary text-primary-foreground mb-6 gap-1.5 rounded-full px-3.5 py-1 text-xs font-semibold tracking-widest shadow-xs'
                  style={{ animationDelay: '0ms' }}
                >
                  <Sparkles className='size-3.5' aria-hidden='true' />
                  <span>ABOUT US</span>
                </Badge>

                <h1
                  id='about-hero-heading'
                  className='landing-animate-fade-up text-4xl leading-[1.12] font-bold tracking-tight text-balance sm:text-5xl xl:text-[3.5rem]'
                  style={{ animationDelay: '70ms' }}
                >
                  <span className='landing-title-gradient'>
                    {t('About Us')}
                  </span>
                </h1>

                <p
                  className='landing-animate-fade-up text-muted-foreground mt-5 max-w-lg text-base leading-relaxed text-pretty sm:text-lg'
                  style={{ animationDelay: '140ms' }}
                >
                  {t(
                    'Dedicated to providing stable and efficient API relay services'
                  )}
                </p>

                {/* Trust & Refund Guarantee Pill Strip */}
                <div
                  className='landing-animate-fade-up mt-8 flex flex-wrap items-center gap-3'
                  style={{ animationDelay: '210ms' }}
                >
                  <div className='border-success/30 bg-success/10 text-success inline-flex items-center gap-2 rounded-full border px-4 py-2 text-sm font-semibold backdrop-blur-sm'>
                    <ShieldCheck className='size-4' aria-hidden='true' />
                    <span>{t('Full refund if unsatisfied')}</span>
                  </div>
                  <span className='text-muted-foreground text-sm'>
                    {t('Thank you for your support and trust')}
                  </span>
                </div>
              </div>

              {/* Right Column: 3D Tilt Card Redemption Glass Panel */}
              <div
                className='landing-animate-scale-in lg:col-span-7'
                style={{ animationDelay: '120ms' }}
              >
                <TiltSpotlightCard
                  asSection
                  ariaLabelledBy='about-recharge-heading'
                  maxTilt={4.5}
                  className='border-border/80 bg-card/85 rounded-3xl border p-6 shadow-2xl backdrop-blur-xl sm:p-8 dark:border-white/10 dark:bg-gradient-to-br dark:from-[#111827]/95 dark:to-[#1e293b]/90'
                >
                  <div className='mb-6 flex items-center gap-3'>
                    <div className='bg-primary/15 text-primary flex size-10 shrink-0 items-center justify-center rounded-xl'>
                      <CreditCard className='size-5' aria-hidden='true' />
                    </div>
                    <div>
                      <h2
                        id='about-recharge-heading'
                        className='text-foreground text-xl font-bold tracking-tight'
                      >
                        {t('Redemption Code Top-up')}
                      </h2>
                      <p className='text-muted-foreground text-sm'>
                        {t(
                          'After purchasing a code, follow the on-page instructions to complete top-up. Contact us anytime if you have questions.'
                        )}
                      </p>
                    </div>
                  </div>

                  <div className='grid grid-cols-1 gap-4 sm:grid-cols-2'>
                    {/* Zero-fee channel */}
                    <div className='landing-card-lift border-primary/45 bg-primary/[0.08] relative flex min-w-0 flex-col justify-between gap-5 overflow-hidden rounded-2xl border p-5'>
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
                        href={ABOUT_LINKS.shopNoFee}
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
                    <div className='landing-card-lift border-border/80 bg-background/50 hover:border-border flex min-w-0 flex-col justify-between gap-5 rounded-2xl border p-5 dark:border-white/10 dark:bg-white/[0.04]'>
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
                        href={ABOUT_LINKS.shopWithFee}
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
                </TiltSpotlightCard>
              </div>
            </div>
          </section>

          {/* Animated AI Model Ecosystem Marquee Ribbon */}
          <ApiEcosystemMarquee paused={paused} onTogglePause={togglePaused} />

          {/* Band 2: Full-Bleed Community & Customer Support with 3D Tilt Cards */}
          <section
            aria-labelledby='about-contact-heading'
            className='bg-muted/20 w-full py-16 sm:py-20 lg:py-24'
          >
            <div className='mx-auto flex w-full max-w-[1400px] flex-col gap-10 px-6 sm:px-8 lg:px-12'>
              <MotionReveal>
                <p className='text-primary mb-2 text-xs font-semibold tracking-widest uppercase'>
                  CONTACT &amp; SUPPORT
                </p>
                <h2
                  id='about-contact-heading'
                  className='text-foreground text-2xl font-bold tracking-tight sm:text-3xl'
                >
                  {t('Community and Support')}
                </h2>
              </MotionReveal>

              <div className='grid grid-cols-1 gap-6 lg:grid-cols-2 lg:gap-8'>
                {/* QQ User Group */}
                <MotionReveal delay={0.05} y={32} className='h-full'>
                  <TiltSpotlightCard
                    subtleBorder
                    maxTilt={4}
                    className='border-border/80 bg-card/85 hover:border-info/45 rounded-3xl border p-6 shadow-sm sm:p-8'
                  >
                    <div className='flex h-full flex-col justify-between gap-6'>
                      <div className='flex items-start gap-4'>
                        <div className='bg-info/12 text-info flex size-12 shrink-0 items-center justify-center rounded-2xl'>
                          <Users className='size-6' aria-hidden='true' />
                        </div>
                        <div>
                          <h3 className='text-foreground text-xl font-bold'>
                            {t('QQ User Group')}
                          </h3>
                          <p className='text-muted-foreground mt-1 text-sm'>
                            {t('Discuss usage questions and get help')}
                          </p>
                        </div>
                      </div>

                      <div className='space-y-4'>
                        <div className='border-border/70 bg-background/70 flex items-center justify-between gap-4 rounded-2xl border px-5 py-4'>
                          <div className='min-w-0'>
                            <div className='text-muted-foreground text-xs'>
                              {t('QQ Group Number')}
                            </div>
                            <div className='text-foreground font-mono text-3xl font-bold tracking-tight tabular-nums'>
                              {ABOUT_CONTACTS.qqGroup}
                            </div>
                          </div>
                          <CopyButton
                            value={ABOUT_CONTACTS.qqGroup}
                            variant='outline'
                            size='sm'
                            tooltip={t('Copy QQ group number')}
                            aria-label={t('Copy QQ group number')}
                          >
                            <span>{t('Copy')}</span>
                          </CopyButton>
                        </div>

                        <a
                          href={ABOUT_LINKS.qqGroupJoin}
                          target='_blank'
                          rel='noopener noreferrer'
                          className={cn(
                            buttonVariants({ variant: 'outline', size: 'lg' }),
                            'group h-11 w-full justify-center gap-2 rounded-xl text-sm font-semibold'
                          )}
                        >
                          <MessageCircle
                            className='size-4'
                            aria-hidden='true'
                          />
                          <span>{t('One-Click Join QQ Group')}</span>
                          <ExternalLink
                            className='size-4 transition-transform duration-200 group-hover:translate-x-0.5 group-hover:-translate-y-0.5'
                            aria-hidden='true'
                          />
                        </a>
                      </div>
                    </div>
                  </TiltSpotlightCard>
                </MotionReveal>

                {/* Customer Support */}
                <MotionReveal delay={0.12} y={32} className='h-full'>
                  <TiltSpotlightCard
                    subtleBorder
                    maxTilt={4}
                    className='border-border/80 bg-card/85 hover:border-success/45 rounded-3xl border p-6 shadow-sm sm:p-8'
                  >
                    <div className='flex h-full flex-col justify-between gap-6'>
                      <div className='flex items-start gap-4'>
                        <div className='bg-success/12 text-success flex size-12 shrink-0 items-center justify-center rounded-2xl'>
                          <Headphones className='size-6' aria-hidden='true' />
                        </div>
                        <div>
                          <h3 className='text-foreground text-xl font-bold'>
                            {t('Customer Support')}
                          </h3>
                          <p className='text-muted-foreground mt-1 text-sm'>
                            {t('Please note your purpose when adding us')}
                          </p>
                        </div>
                      </div>

                      <div className='flex flex-col gap-3.5'>
                        <div className='border-border/70 bg-background/70 flex items-center justify-between gap-3 rounded-2xl border px-5 py-4'>
                          <div className='min-w-0'>
                            <div className='text-muted-foreground text-xs'>
                              {t('WeChat ID')}
                            </div>
                            <div className='text-foreground truncate font-mono text-xl font-bold'>
                              {ABOUT_CONTACTS.wechat}
                            </div>
                          </div>
                          <CopyButton
                            value={ABOUT_CONTACTS.wechat}
                            variant='outline'
                            size='sm'
                            tooltip={t('Copy WeChat ID')}
                            aria-label={t('Copy WeChat ID')}
                          >
                            <span>{t('Copy')}</span>
                          </CopyButton>
                        </div>

                        <div className='border-border/70 bg-background/70 flex items-center justify-between gap-3 rounded-2xl border px-5 py-4'>
                          <div className='min-w-0'>
                            <div className='text-muted-foreground text-xs'>
                              QQ
                            </div>
                            <div className='text-foreground font-mono text-xl font-bold tabular-nums'>
                              {ABOUT_CONTACTS.supportQQ}
                            </div>
                          </div>
                          <CopyButton
                            value={ABOUT_CONTACTS.supportQQ}
                            variant='outline'
                            size='sm'
                            tooltip={t('Copy support QQ')}
                            aria-label={t('Copy support QQ')}
                          >
                            <span>{t('Copy')}</span>
                          </CopyButton>
                        </div>
                      </div>
                    </div>
                  </TiltSpotlightCard>
                </MotionReveal>
              </div>
            </div>
          </section>

          {/* Band 3: Full-Bleed Trust & Refund Guarantee Strip */}
          <section className='border-border/50 w-full border-t py-12 sm:py-14'>
            <MotionReveal
              y={16}
              className='mx-auto flex w-full max-w-[1400px] flex-col items-center justify-center gap-3 px-6 text-center sm:flex-row sm:gap-6 sm:px-8 lg:px-12'
            >
              <span className='text-muted-foreground text-base'>
                {t('Thank you for your support and trust')}
              </span>
              <span aria-hidden='true' className='text-border hidden sm:inline'>
                |
              </span>
              <span className='text-success inline-flex items-center gap-2 text-base font-semibold'>
                <ShieldCheck className='size-5' aria-hidden='true' />
                <span>{t('Full refund if unsatisfied')}</span>
              </span>
            </MotionReveal>
          </section>
        </main>
      </TooltipProvider>
      <Footer />
    </PublicLayout>
  )
}
