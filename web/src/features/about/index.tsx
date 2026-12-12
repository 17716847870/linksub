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
  ArrowUpRight,
  Headphones,
  MessageCircle,
  ShieldCheck,
  Users,
} from 'lucide-react'
import { useTranslation } from 'react-i18next'

import { CopyButton } from '@/components/copy-button'
import { LinkSubLanding } from '@/components/linksub-motion'
import { buttonVariants } from '@/components/ui/button'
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

  return (
    <LinkSubLanding
      intro={
        <>
          <p className='linksub-signal'>LinkSub</p>
          <h1 id='landing-title'>
            <span>{t('About Us')}</span>
          </h1>
          <p className='linksub-summary'>
            {t(
              'Dedicated to providing stable and efficient API relay services'
            )}
          </p>
        </>
      }
      actions={
        <div className='linksub-actions flex-wrap text-sm'>
          <span className='inline-flex items-center gap-2'>
            <ShieldCheck className='text-success size-5' aria-hidden='true' />
            {t('Full refund if unsatisfied')}
          </span>
          <span className='text-muted-foreground'>
            {t('Thank you for your support and trust')}
          </span>
        </div>
      }
    >
      <section
        className='linksub-wrap linksub-quick'
        aria-labelledby='about-recharge-heading'
      >
        <h2 id='about-recharge-heading' className='linksub-heading'>
          {t('Redemption Code Top-up')}
        </h2>
        <p className='text-muted-foreground mt-3 text-sm'>
          {t(
            'After purchasing a code, follow the on-page instructions to complete top-up. Contact us anytime if you have questions.'
          )}
        </p>
        <div className='mt-5 grid gap-4 md:grid-cols-2'>
          <a
            href={ABOUT_LINKS.shopNoFee}
            target='_blank'
            rel='noopener noreferrer'
            className='linksub-shortcut'
            aria-label={t('Buy Code Now (No Fee)')}
          >
            <strong>{t('Buy Code (No Fee)')}</strong>
            <span>
              {t(
                'Zero handling fee channel with automatic code delivery after payment.'
              )}
            </span>
            <ArrowUpRight aria-hidden='true' />
          </a>
          <a
            href={ABOUT_LINKS.shopWithFee}
            target='_blank'
            rel='noopener noreferrer'
            className='linksub-shortcut linksub-wallet'
            aria-label={t('Buy Code Now (3% Fee)')}
          >
            <strong>{t('Buy Code (3% Fee)')}</strong>
            <span>
              {t('Alternative card shop with a 3% platform service fee.')}
            </span>
            <ArrowUpRight aria-hidden='true' />
          </a>
        </div>
      </section>
      <section
        aria-labelledby='about-contact-heading'
        className='linksub-wrap linksub-band'
      >
        <h2 id='about-contact-heading' className='linksub-heading'>
          {t('Community and Support')}
        </h2>
        <div className='mt-6 grid grid-cols-1 gap-6 lg:grid-cols-2'>
          <div className='flex min-w-0 flex-col gap-4'>
            <h3 className='flex items-center gap-3 text-lg font-semibold'>
              <Users className='text-info size-5' aria-hidden='true' />
              {t('QQ User Group')}
            </h3>
            <p className='text-muted-foreground text-sm'>
              {t('Discuss usage questions and get help')}
            </p>
            <ContactDetails
              label={t('QQ Group Number')}
              value={ABOUT_CONTACTS.qqGroup}
              copyLabel={t('Copy QQ group number')}
            />
            <a
              href={ABOUT_LINKS.qqGroupJoin}
              target='_blank'
              rel='noopener noreferrer'
              className={cn(
                buttonVariants({ variant: 'outline', size: 'lg' }),
                'h-auto min-h-11 w-full gap-2 whitespace-normal'
              )}
            >
              <MessageCircle aria-hidden='true' />
              <span>{t('One-Click Join QQ Group')}</span>
              <ArrowUpRight aria-hidden='true' />
            </a>
          </div>
          <div className='flex min-w-0 flex-col gap-4'>
            <h3 className='flex items-center gap-3 text-lg font-semibold'>
              <Headphones className='text-success size-5' aria-hidden='true' />
              {t('Customer Support')}
            </h3>
            <p className='text-muted-foreground text-sm'>
              {t('Please note your purpose when adding us')}
            </p>
            <ContactDetails
              label={t('WeChat ID')}
              value={ABOUT_CONTACTS.wechat}
              copyLabel={t('Copy WeChat ID')}
            />
            <ContactDetails
              label='QQ'
              value={ABOUT_CONTACTS.supportQQ}
              copyLabel={t('Copy support QQ')}
            />
          </div>
        </div>
      </section>
      <section className='linksub-wrap linksub-band flex flex-col items-center justify-center gap-3 text-center sm:flex-row sm:gap-6'>
        <span className='text-muted-foreground'>
          {t('Thank you for your support and trust')}
        </span>
        <span className='text-success inline-flex items-center gap-2 font-semibold'>
          <ShieldCheck className='size-5' aria-hidden='true' />
          {t('Full refund if unsatisfied')}
        </span>
      </section>
    </LinkSubLanding>
  )
}

function ContactDetails(props: {
  label: string
  value: string
  copyLabel: string
}) {
  const { t } = useTranslation()
  return (
    <div className='bg-card flex flex-wrap items-center justify-between gap-3 rounded-xl border p-4'>
      <div className='min-w-0'>
        <div className='text-muted-foreground text-xs'>{props.label}</div>
        <div className='font-mono text-lg font-semibold wrap-anywhere'>
          {props.value}
        </div>
      </div>
      <CopyButton
        value={props.value}
        variant='outline'
        size='sm'
        tooltip={props.copyLabel}
      >
        {t('Copy')}
      </CopyButton>
    </div>
  )
}
