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
import { useQuery } from '@tanstack/react-query'
import { Link, useRouterState } from '@tanstack/react-router'
import { ArrowRight, Megaphone, Sparkles } from 'lucide-react'
import { useEffect } from 'react'
import { useTranslation } from 'react-i18next'

import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { useIsSidebarModuleVisible } from '@/hooks/use-sidebar-config'
import { useStatus } from '@/hooks/use-status'
import { toIntlLocale } from '@/i18n/languages'
import { formatTimestampToDate } from '@/lib/format'
import { cn } from '@/lib/utils'
import { useSystemConfigStore } from '@/stores/system-config-store'

import { getTopUpCampaignBanner } from '../api'
import {
  formatCampaignRuleSummary,
  getCampaignNextTransitionDelayMs,
  getCampaignRuleKey,
} from '../lib/rules'

export function TopUpCampaignBanner() {
  const { t, i18n } = useTranslation()
  const locale = toIntlLocale(i18n.resolvedLanguage || i18n.language)
  useSystemConfigStore((state) => state.config.currency)
  const { status } = useStatus()
  const isWalletVisible = useIsSidebarModuleVisible('/wallet')
  const canShowBanner = Boolean(status) && isWalletVisible
  const pathname = useRouterState({
    select: (state) => state.location.pathname,
  })

  const query = useQuery({
    queryKey: ['topup-campaign-banner'],
    queryFn: getTopUpCampaignBanner,
    enabled: canShowBanner,
    staleTime: 60_000,
    refetchInterval: 60_000,
    refetchOnWindowFocus: true,
    retry: false,
    meta: { errorToast: false },
  })

  const campaign = query.data
  const campaignId = campaign?.id
  const campaignPhase = campaign?.phase
  const campaignStartTime = campaign?.start_time
  const campaignEndTime = campaign?.end_time
  const dataUpdatedAt = query.dataUpdatedAt
  const errorUpdatedAt = query.errorUpdatedAt
  const refetchBanner = query.refetch

  useEffect(() => {
    if (
      !canShowBanner ||
      !campaignId ||
      !campaignStartTime ||
      !campaignEndTime
    ) {
      return
    }
    const delayMs = getCampaignNextTransitionDelayMs({
      phase: campaignPhase,
      start_time: campaignStartTime,
      end_time: campaignEndTime,
    })
    const timer = window.setTimeout(() => {
      void refetchBanner()
    }, delayMs)
    return () => window.clearTimeout(timer)
  }, [
    canShowBanner,
    campaignId,
    campaignPhase,
    campaignStartTime,
    campaignEndTime,
    dataUpdatedAt,
    errorUpdatedAt,
    refetchBanner,
  ])

  if (!canShowBanner || !campaign) return null

  const isUpcoming = campaign.phase === 'upcoming'
  const visibleRules = campaign.rules.slice(0, 3)
  const extraRulesCount = Math.max(
    0,
    campaign.rules.length - visibleRules.length
  )
  const isOnWallet = pathname === '/wallet' || pathname.startsWith('/wallet/')

  return (
    <div
      role='region'
      aria-label={t('Top-up campaign announcement')}
      className={cn(
        'shrink-0 border-b px-3 py-2 text-sm sm:px-4',
        isUpcoming
          ? 'border-info/25 bg-info/10 text-foreground'
          : 'border-warning/30 bg-warning/10 text-foreground'
      )}
    >
      <div className='flex flex-wrap items-center justify-between gap-x-3 gap-y-1.5'>
        <div className='flex min-w-0 flex-1 flex-wrap items-center gap-x-2 gap-y-1'>
          <Badge
            variant={isUpcoming ? 'secondary' : 'default'}
            className='shrink-0 gap-1 font-medium'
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

          <span className='font-semibold'>{campaign.name}</span>

          {visibleRules.length > 0 && (
            <div className='flex flex-wrap items-center gap-1'>
              {visibleRules.map((rule) => (
                <Badge
                  key={getCampaignRuleKey(rule)}
                  variant='outline'
                  className='bg-background/70 h-5 px-1.5 text-xs font-normal whitespace-nowrap'
                >
                  {formatCampaignRuleSummary(rule, t, locale)}
                </Badge>
              ))}
              {extraRulesCount > 0 && (
                <span className='text-muted-foreground text-xs'>
                  {t('+{{count}} more', { count: extraRulesCount })}
                </span>
              )}
            </div>
          )}

          <span className='text-muted-foreground text-xs tabular-nums'>
            {isUpcoming
              ? t('Starts {{time}}', {
                  time: formatTimestampToDate(campaign.start_time),
                })
              : t('Ends {{time}}', {
                  time: formatTimestampToDate(campaign.end_time),
                })}
          </span>
        </div>

        {!isOnWallet && (
          <div className='flex shrink-0 items-center gap-1.5'>
            <Button
              size='xs'
              variant={isUpcoming ? 'outline' : 'default'}
              render={<Link to='/wallet' />}
            >
              <span>{isUpcoming ? t('Go to Wallet') : t('Join Now')}</span>
              <ArrowRight className='ml-1 h-3 w-3' aria-hidden='true' />
            </Button>
          </div>
        )}
      </div>
    </div>
  )
}
