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
  ArrowUpRight,
  ChevronRight,
  CreditCard,
  Gift,
  LayoutGrid,
  MessageCircle,
  ShieldAlert,
  SquareTerminal,
} from 'lucide-react'
import { useTranslation } from 'react-i18next'

import card from '@/assets/linksub/card.svg'
import gift from '@/assets/linksub/gift.svg'
import terminal from '@/assets/linksub/terminal.svg'
import { CopyButton } from '@/components/copy-button'
import { LinkSubLanding } from '@/components/linksub-motion'
import { buttonVariants } from '@/components/ui/button'
import { useThemeCustomization } from '@/context/theme-customization-provider'
import { useTopNavLinks } from '@/hooks/use-top-nav-links'
import { cn } from '@/lib/utils'
import { useAuthStore } from '@/stores/auth-store'

const LINKSUB_LINKS = {
  docs: 'https://docs.linksub.fun/',
  shopNoFee: 'https://catfk.com/shop/7WX96HH0',
  shopWithFee: 'https://wzyp.cn/shop/BZ43XQTY',
  qqGroupJoin: 'https://qm.qq.com/q/ZsdaouHBGU',
} as const

const LINKSUB_QQ_GROUP = '1070317601'

export function Home() {
  const { t } = useTranslation()
  const { customization } = useThemeCustomization()
  const isGlass = customization.preset === 'liquid-glass'
  const user = useAuthStore((state) => state.auth.user)
  const walletTarget = user ? '/wallet' : '/sign-in'
  const navLinks = useTopNavLinks()
  // Restricted entries stay in the header with its existing sign-in prompt.
  const shortcuts = navLinks.filter(
    (link) => !link.disabled && !link.requiresAuth && !link.external
  )
  const consoleLink = shortcuts.find((link) => link.href === '/dashboard')
  const modelsLink = shortcuts.find((link) => link.href === '/pricing')
  const qqLabel = t('Click here to join QQ Group (1070317601)')

  return (
    <LinkSubLanding
      intro={
        <>
          <p className='linksub-signal'>{t('Welcome to linksub.fun API')}</p>
          <h1 id='landing-title'>
            {t('One unified API')} <span>{t('Many models')}</span>
          </h1>
          <p className='linksub-summary'>
            {t('Access leading AI models worldwide through a single API.')}
          </p>
        </>
      }
      actions={
        (consoleLink || modelsLink) && (
          <div className='linksub-actions'>
            {consoleLink && (
              <Link
                to={consoleLink.href}
                className={cn(
                  buttonVariants({ size: 'lg' }),
                  'linksub-primary'
                )}
              >
                {t('Open console')} <ArrowRight aria-hidden='true' />
              </Link>
            )}
            {modelsLink && (
              <Link
                to={modelsLink.href}
                className={cn(
                  buttonVariants({ size: 'lg', variant: 'outline' }),
                  'linksub-secondary'
                )}
              >
                <LayoutGrid aria-hidden='true' /> {modelsLink.title}
              </Link>
            )}
          </div>
        )
      }
    >
      <section
        className='linksub-wrap linksub-quick'
        aria-labelledby='quick-links'
      >
        <div className='flex flex-wrap items-center justify-between gap-2'>
          <h2 id='quick-links' className='linksub-heading'>
            {t('Quick access')}
          </h2>
          <a
            href={LINKSUB_LINKS.qqGroupJoin}
            target='_blank'
            rel='noopener noreferrer'
            aria-label={qqLabel}
            className='linksub-text-link'
          >
            <MessageCircle className='size-4' aria-hidden='true' />
            {t('Join QQ Group')}{' '}
            <ArrowUpRight className='size-4' aria-hidden='true' />
          </a>
        </div>
        <div className='mt-5 grid grid-cols-1 gap-3 md:grid-cols-3 xl:gap-5'>
          <a
            className='linksub-shortcut'
            href={LINKSUB_LINKS.shopNoFee}
            target='_blank'
            rel='noopener noreferrer'
            aria-label={t('Buy Code Now (No Fee)')}
          >
            {isGlass ? (
              <CreditCard aria-hidden='true' />
            ) : (
              <img src={card} alt='' />
            )}
            <strong>{t('Buy a code')}</strong>
            <span>{t('Recommended · 0% Fee')}</span>
            <ArrowRight aria-hidden='true' />
          </a>
          <Link className='linksub-shortcut linksub-wallet' to={walletTarget}>
            {isGlass ? <Gift aria-hidden='true' /> : <img src={gift} alt='' />}
            <strong>{t('Redeem')}</strong>
            <span>{t('Go to Wallet')}</span>
            <ArrowRight aria-hidden='true' />
          </Link>
          <a
            className='linksub-shortcut linksub-docs'
            href={LINKSUB_LINKS.docs}
            target='_blank'
            rel='noopener noreferrer'
          >
            {isGlass ? (
              <SquareTerminal aria-hidden='true' />
            ) : (
              <img src={terminal} alt='' />
            )}
            <strong>{t('Setup Tutorials')}</strong>
            <span>{t('Configure AI clients')}</span>
            <ArrowRight aria-hidden='true' />
          </a>
        </div>
        <div className='text-muted-foreground mt-4 flex flex-wrap items-center gap-x-4 gap-y-2 text-sm'>
          <span>
            {t(
              'Zero handling fee channel with automatic code delivery after payment.'
            )}
          </span>
          <a
            href={LINKSUB_LINKS.shopWithFee}
            target='_blank'
            rel='noopener noreferrer'
            className='linksub-text-link'
          >
            {t('Buy Code Now (3% Fee)')}{' '}
            <ArrowUpRight className='size-4' aria-hidden='true' />
          </a>
        </div>
      </section>
      <UsageGuide walletTarget={walletTarget} />
      <section
        className='linksub-wrap linksub-band grid items-center gap-6 lg:grid-cols-[1fr_auto]'
        aria-labelledby='home-qq-heading'
      >
        <div className='flex flex-col gap-2'>
          <h2 id='home-qq-heading' className='linksub-heading'>
            {t('Join QQ Group')}
          </h2>
          <p className='text-muted-foreground text-sm'>
            {t(
              'If you have usage questions, top-up inquiries, or need help, welcome to join our QQ group:'
            )}
          </p>
          <p className='text-muted-foreground text-sm'>
            {t(
              'If you want to avoid handling fees, join our QQ group and contact an admin to top up:'
            )}
          </p>
          <p className='text-muted-foreground text-sm'>
            {t(
              'Please keep your redemption code safe. If you encounter any issues, please contact an admin in the QQ group.'
            )}
          </p>
        </div>
        <div className='flex min-w-0 flex-col gap-3'>
          <div className='flex flex-wrap items-center justify-between gap-2'>
            <span className='text-muted-foreground text-sm'>
              {t('QQ Group Number')}
            </span>
            <span className='font-mono text-lg font-semibold'>
              {LINKSUB_QQ_GROUP}
            </span>
            <CopyButton
              value={LINKSUB_QQ_GROUP}
              variant='outline'
              size='sm'
              tooltip={t('Copy QQ group number')}
            >
              {t('Copy')}
            </CopyButton>
          </div>
          <a
            href={LINKSUB_LINKS.qqGroupJoin}
            target='_blank'
            rel='noopener noreferrer'
            className={cn(
              buttonVariants({ size: 'lg' }),
              'linksub-primary h-auto min-h-10 whitespace-normal'
            )}
          >
            {qqLabel} <ArrowUpRight aria-hidden='true' />
          </a>
        </div>
      </section>
    </LinkSubLanding>
  )
}

function UsageGuide(props: { walletTarget: '/wallet' | '/sign-in' }) {
  const { t } = useTranslation()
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
    <section
      aria-labelledby='home-guide-heading'
      className='linksub-wrap linksub-band'
    >
      <div className='flex flex-wrap items-center justify-between gap-3'>
        <h2 id='home-guide-heading' className='linksub-heading'>
          {t('Usage Guide')}
        </h2>
        <a
          href={LINKSUB_LINKS.docs}
          target='_blank'
          rel='noopener noreferrer'
          className='linksub-text-link'
        >
          {t('Text Setup Tutorials for Various Apps')}{' '}
          <ArrowUpRight aria-hidden='true' className='size-4' />
        </a>
      </div>
      <p className='text-muted-foreground mt-3 text-sm'>
        {t('Follow these 6 steps to purchase and redeem your quota.')}
      </p>
      <ol className='my-7 grid grid-cols-1 gap-6 sm:grid-cols-2 lg:grid-cols-3'>
        {usageSteps.map((step) => (
          <li key={step.number} className='flex items-baseline gap-3'>
            <span aria-hidden='true' className='text-primary font-mono text-sm'>
              {step.number}
            </span>
            <div>
              <h3 className='font-semibold'>{step.title}</h3>
              <p className='text-muted-foreground mt-1 text-sm leading-relaxed'>
                {step.description}
              </p>
            </div>
          </li>
        ))}
      </ol>
      <aside
        role='note'
        className='bg-warning/10 flex gap-3 rounded-lg p-4 text-sm'
      >
        <ShieldAlert
          className='text-warning size-5 shrink-0'
          aria-hidden='true'
        />
        <div>
          <strong>{t('Notice for Xianyu Buyers')}</strong>
          <p className='text-muted-foreground mt-1'>
            {t(
              'Xianyu buyers: please check the Redemption Path below to redeem your quota step by step, and join the QQ group (1070317601) at the bottom of the page.'
            )}
          </p>
        </div>
      </aside>
      <div className='mt-8 flex flex-wrap items-center justify-between gap-3'>
        <h3 className='text-lg font-semibold'>{t('Quota Redemption Path')}</h3>
        <Link
          to={props.walletTarget}
          className={buttonVariants({ variant: 'outline' })}
        >
          {t('Go to Wallet')} <ArrowRight aria-hidden='true' />
        </Link>
      </div>
      <ol className='my-4 grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-4'>
        {redemptionPathSteps.map((label, index) => (
          <li
            key={label}
            className='bg-card flex items-center gap-3 rounded-lg border p-3 text-sm'
          >
            <span className='text-primary font-mono'>{index + 1}</span>
            {label}
            {index < redemptionPathSteps.length - 1 && (
              <ChevronRight
                className='text-muted-foreground ms-auto hidden size-4 shrink-0 lg:block'
                aria-hidden='true'
              />
            )}
          </li>
        ))}
      </ol>
      <p className='text-muted-foreground text-sm'>
        {t(
          'After purchasing a code, sign in to linksub.fun and go to Console → Wallet in the top navigation bar to redeem it so your quota is credited.'
        )}
      </p>
    </section>
  )
}
