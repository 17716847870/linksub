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
import { ArrowDown, Clock, Megaphone, Sparkles } from 'lucide-react'
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'

import { Alert, AlertDescription } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { TitledCard } from '@/components/ui/titled-card'
import {
  formatCampaignRuleSummary,
  getCampaignRuleKey,
} from '@/features/topup-campaigns/lib/rules'
import type { PublicTopUpCampaign } from '@/features/topup-campaigns/types'
import { toIntlLocale } from '@/i18n/languages'
import { formatTimestampToDate } from '@/lib/format'
import { useSystemConfigStore } from '@/stores/system-config-store'

interface TopUpCampaignCardProps {
  campaign: PublicTopUpCampaign | null
  redemptionEnabled?: boolean
  onGoToRedeem?: () => void
}

export function TopUpCampaignCard(props: TopUpCampaignCardProps) {
  const { t, i18n } = useTranslation()
  const locale = toIntlLocale(i18n.resolvedLanguage || i18n.language)
  useSystemConfigStore((state) => state.config.currency)

  const campaign = props.campaign
  if (!campaign || props.redemptionEnabled === false) {
    return null
  }

  const isUpcoming = campaign.phase === 'upcoming'

  let headerAction: ReactNode = null
  if (isUpcoming) {
    headerAction = (
      <Badge
        variant='outline'
        className='border-info/30 bg-info/10 text-info h-7 px-2.5 text-xs font-medium tabular-nums'
      >
        {t('Starts {{time}}', {
          time: formatTimestampToDate(campaign.start_time),
        })}
      </Badge>
    )
  } else if (props.onGoToRedeem) {
    headerAction = (
      <Button
        variant='default'
        size='sm'
        onClick={props.onGoToRedeem}
        className='w-full gap-1.5 sm:w-auto'
      >
        <span>{t('Redeem Now')}</span>
        <ArrowDown className='h-3.5 w-3.5' aria-hidden='true' />
      </Button>
    )
  }

  return (
    <TitledCard
      title={
        <span className='flex flex-wrap items-center gap-2'>
          <span>{campaign.name}</span>
          <Badge
            variant={isUpcoming ? 'secondary' : 'default'}
            className='gap-1 font-medium'
          >
            {isUpcoming ? (
              <Megaphone className='h-3 w-3' aria-hidden='true' />
            ) : (
              <Sparkles className='h-3 w-3' aria-hidden='true' />
            )}
            <span>
              {isUpcoming ? t('Campaign Preview') : t('Live Campaign')}
            </span>
          </Badge>
        </span>
      }
      description={
        <span className='inline-flex flex-wrap items-center gap-1.5 tabular-nums'>
          <Clock className='h-3.5 w-3.5 shrink-0' aria-hidden='true' />
          <span>
            {formatTimestampToDate(campaign.start_time)} –{' '}
            {formatTimestampToDate(campaign.end_time)}
          </span>
        </span>
      }
      icon={
        isUpcoming ? (
          <Megaphone className='h-4 w-4' />
        ) : (
          <Sparkles className='h-4 w-4' />
        )
      }
      iconTone={isUpcoming ? 'info' : 'warning'}
      disableHoverEffect
      className={isUpcoming ? 'border-info/30' : 'border-warning/35'}
      action={headerAction}
      contentClassName='space-y-4'
    >
      {campaign.description && (
        <p className='text-muted-foreground text-sm leading-relaxed whitespace-pre-line'>
          {campaign.description}
        </p>
      )}

      {campaign.rules.length > 0 && (
        <div className='space-y-2'>
          <div className='text-muted-foreground text-xs font-medium tracking-wider uppercase'>
            {t('Bonus Rules')}
          </div>
          <div className='flex flex-wrap gap-2'>
            {campaign.rules.map((rule) => (
              <Badge
                key={getCampaignRuleKey(rule)}
                variant='secondary'
                className='h-auto px-2.5 py-1 text-xs font-medium'
              >
                {formatCampaignRuleSummary(rule, t, locale)}
              </Badge>
            ))}
          </div>
        </div>
      )}

      {campaign.rule_text && (
        <div className='space-y-2'>
          <div className='text-muted-foreground text-xs font-medium tracking-wider uppercase'>
            {t('Campaign Rules')}
          </div>
          <div className='bg-muted/30 text-muted-foreground rounded-lg border px-3.5 py-2.5 text-xs leading-relaxed whitespace-pre-line sm:text-sm'>
            {campaign.rule_text}
          </div>
        </div>
      )}

      {isUpcoming && (
        <Alert className='border-info/25 bg-info/5 text-info'>
          <AlertDescription className='text-info'>
            {t(
              'This campaign has not started yet. Redemptions made now will not receive campaign bonuses.'
            )}
          </AlertDescription>
        </Alert>
      )}

      <div className='text-muted-foreground flex flex-wrap items-center gap-x-4 gap-y-1 border-t pt-3 text-xs'>
        <span>{t('Applies to redemption code top-ups only.')}</span>
        {campaign.exclude_referral_rebate && (
          <span>
            {t(
              'Redemptions that qualify for this campaign bonus are not included in referral rebates.'
            )}
          </span>
        )}
      </div>
    </TitledCard>
  )
}
