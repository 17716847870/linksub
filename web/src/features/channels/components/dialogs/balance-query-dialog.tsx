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
import { useQueryClient } from '@tanstack/react-query'
import { Loader2, RefreshCw, DollarSign } from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import {
  CodeBlock,
  CodeBlockCopyButton,
} from '@/components/ai-elements/code-block'
import { Dialog } from '@/components/dialog'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { IconBadge } from '@/components/ui/icon-badge'
import { Separator } from '@/components/ui/separator'
import { toIntlLocale } from '@/i18n/languages'
import { formatCurrencyFromUSD, getCurrencyLabel } from '@/lib/currency'
import { formatTimestampToDate } from '@/lib/format'
import { handleServerError } from '@/lib/handle-server-error'
import { createServerError } from '@/lib/server-error-message'
import { cn } from '@/lib/utils'
import {
  DEFAULT_CURRENCY_CONFIG,
  useSystemConfigStore,
} from '@/stores/system-config-store'

import { getCodexUsage, updateChannelBalance } from '../../api'
import { CHANNEL_STATUS } from '../../constants'
import {
  channelsQueryKeys,
  computeChannelProfit,
  computeTagAggregateBalance,
  formatSignedCurrencyFromUSD,
  getProfitToneClass,
  isMultiKeyChannel,
  isTagAggregateRow,
  type ChannelProfitPeriod,
  type TagRow,
} from '../../lib'
import type { Channel } from '../../types'
import { useChannels } from '../channels-provider'
import {
  CodexUsageDialog,
  type CodexUsageDialogData,
} from './codex-usage-dialog'

const DEFAULT_SAME_HOST_REFRESH_DELAY_MS = 1200

function normalizeUpstreamHost(baseUrl: string | undefined): string {
  return (baseUrl || '').trim().replace(/\/+$/, '').toLowerCase()
}

type BalanceQueryDialogProps = {
  initialRawResponse?: string
  open: boolean
  onOpenChange: (open: boolean) => void
  sameHostRefreshDelayMs?: number
}

type ProfitPeriodCardProps = {
  title: string
  period: ChannelProfitPeriod
  formatAmount: (amountUSD: number) => string
  formatProfit: (profitUSD: number) => string
  emptyUpstreamLabel: string
  partialSyncLabel?: string
}

function ProfitPeriodCard(props: ProfitPeriodCardProps) {
  const { t } = useTranslation()
  const isPartialSync =
    props.period.syncedCount > 0 &&
    props.period.syncedCount < props.period.totalCount
  const displayedSiteUSD = isPartialSync
    ? props.period.matchedSiteUSD
    : props.period.siteUSD
  const siteSoldLabel = isPartialSync ? t('Site Sold (Synced)') : t('Site Sold')
  const upstreamDisplay =
    props.period.upstreamUSD !== null
      ? props.formatAmount(props.period.upstreamUSD)
      : props.emptyUpstreamLabel
  const profitDisplay =
    props.period.profitUSD !== null
      ? props.formatProfit(props.period.profitUSD)
      : '-'

  return (
    <div className='bg-muted/40 flex flex-col gap-2.5 rounded-lg border p-3.5'>
      <div className='flex items-center justify-between gap-2'>
        <span className='text-sm font-semibold'>{props.title}</span>
        {props.partialSyncLabel && (
          <span className='text-muted-foreground text-[11px]'>
            {props.partialSyncLabel}
          </span>
        )}
      </div>

      <dl className='space-y-1.5 text-sm tabular-nums'>
        <div className='flex items-center justify-between gap-2'>
          <dt className='text-muted-foreground text-xs'>{siteSoldLabel}</dt>
          <dd className='font-medium'>
            {props.formatAmount(displayedSiteUSD)}
          </dd>
        </div>
        <div className='flex items-center justify-between gap-2'>
          <dt className='text-muted-foreground text-xs'>
            {t('Upstream Spent')}
          </dt>
          <dd
            className={cn(
              props.period.upstreamUSD !== null
                ? 'font-medium'
                : 'text-muted-foreground text-xs'
            )}
          >
            {upstreamDisplay}
          </dd>
        </div>
      </dl>

      <Separator />

      <div className='flex items-baseline justify-between gap-2 tabular-nums'>
        <span className='text-muted-foreground text-xs font-medium'>
          {t('Profit')}
        </span>
        <span
          className={cn(
            'text-lg font-bold',
            getProfitToneClass(props.period.profitUSD)
          )}
        >
          {profitDisplay}
        </span>
      </div>

      {isPartialSync && (
        <div className='text-muted-foreground flex items-center justify-between gap-2 text-[11px] tabular-nums'>
          <span>{t('All Sub-channels Sold')}</span>
          <span>{props.formatAmount(props.period.siteUSD)}</span>
        </div>
      )}
    </div>
  )
}

export function BalanceQueryDialog(props: BalanceQueryDialogProps) {
  const { t, i18n } = useTranslation()
  const { currentRow, setCurrentRow } = useChannels()
  const queryClient = useQueryClient()
  const quotaPerUnit = useSystemConfigStore(
    (s) =>
      s.config?.currency?.quotaPerUnit ?? DEFAULT_CURRENCY_CONFIG.quotaPerUnit
  )
  const [isQuerying, setIsQuerying] = useState(false)
  const [refreshProgress, setRefreshProgress] = useState<{
    current: number
    total: number
  } | null>(null)
  const [rawResponse, setRawResponse] = useState<string | null>(
    props.initialRawResponse ?? null
  )
  const [codexUsageResponse, setCodexUsageResponse] =
    useState<CodexUsageDialogData | null>(null)

  const isTagRow = currentRow ? isTagAggregateRow(currentRow) : false
  const isCodex = Boolean(currentRow && !isTagRow && currentRow.type === 57)
  const locale = toIntlLocale(i18n.resolvedLanguage || i18n.language)
  const currencyLabel = getCurrencyLabel()
  const tokenSuffix = currencyLabel === 'Tokens' ? ' Tokens' : ''

  const formatAmount = (amountUSD: number) => {
    const formatted = formatCurrencyFromUSD(amountUSD, {
      digitsLarge: 2,
      digitsSmall: 4,
      abbreviate: false,
      locale,
    })
    return tokenSuffix && formatted !== '-'
      ? `${formatted}${tokenSuffix}`
      : formatted
  }

  const formatProfit = (profitUSD: number) => {
    const formatted = formatSignedCurrencyFromUSD(profitUSD, {
      digitsLarge: 2,
      digitsSmall: 4,
      abbreviate: false,
      locale,
    })
    return tokenSuffix && formatted !== '-'
      ? `${formatted}${tokenSuffix}`
      : formatted
  }

  const profitSummary = useMemo(() => {
    if (!currentRow) return null
    return computeChannelProfit(currentRow, quotaPerUnit)
  }, [currentRow, quotaPerUnit])

  const handleQueryCodexUsage = async () => {
    const row = currentRow
    if (!row) return
    setIsQuerying(true)
    try {
      const res = await getCodexUsage(row.id)
      if (!res.success) {
        throw createServerError(res, t('Failed to fetch usage'))
      }
      setCodexUsageResponse(res)
    } catch (error: unknown) {
      handleServerError(error, t('Failed to fetch usage'))
    } finally {
      setIsQuerying(false)
    }
  }

  useEffect(() => {
    if (!isCodex) return
    if (!props.open) return
    void handleQueryCodexUsage()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [props.open, isCodex])

  if (!currentRow || !profitSummary) return null

  const applyBalanceUpdate = (
    target: Channel,
    response: Awaited<ReturnType<typeof updateChannelBalance>>,
    now: number
  ): Channel => ({
    ...target,
    balance: response.balance ?? target.balance,
    balance_updated_time: now,
    used_quota: response.used_quota ?? target.used_quota,
    today_used_quota: response.today_used_quota ?? target.today_used_quota,
    upstream_used:
      response.upstream_used !== undefined
        ? response.upstream_used
        : target.upstream_used,
    upstream_today_used:
      response.upstream_today_used !== undefined
        ? response.upstream_today_used
        : target.upstream_today_used,
    upstream_used_updated_time:
      response.upstream_used_updated_time ?? target.upstream_used_updated_time,
  })

  const handleQuerySingleBalance = async () => {
    setIsQuerying(true)
    try {
      const response = await updateChannelBalance(currentRow.id)
      if (response.success && response.balance !== undefined) {
        const now = Math.floor(Date.now() / 1000)
        if (response.upstream_usage_synced === false) {
          toast.warning(
            t('Balance updated, but upstream spend was not returned')
          )
        } else {
          toast.success(t('Balance updated successfully'))
        }
        setCurrentRow(applyBalanceUpdate(currentRow, response, now))
        await queryClient.invalidateQueries({
          queryKey: channelsQueryKeys.lists(),
        })
        setRawResponse(null)
      } else if (response.success && response.raw_response !== undefined) {
        setRawResponse(response.raw_response)
      } else {
        handleServerError(response, t('Failed to query balance'))
      }
    } catch (error: unknown) {
      handleServerError(error, t('Failed to query balance'))
    } finally {
      setIsQuerying(false)
    }
  }

  const handleQueryTagBalances = async (tagRow: TagRow) => {
    const queryableChildren = tagRow.children.filter(
      (child) =>
        child.status === CHANNEL_STATUS.ENABLED && !isMultiKeyChannel(child)
    )
    if (queryableChildren.length === 0) {
      toast.error(t('No queryable enabled channels in this group'))
      return
    }

    setIsQuerying(true)
    setRefreshProgress({ current: 0, total: queryableChildren.length })
    const updatedMap = new Map<number, Channel>()
    const sameHostDelayMs =
      props.sameHostRefreshDelayMs ?? DEFAULT_SAME_HOST_REFRESH_DELAY_MS
    let successCount = 0
    let failCount = 0
    let usageMissingCount = 0
    const lastHostRequestAt = new Map<string, number>()

    try {
      for (let i = 0; i < queryableChildren.length; i += 1) {
        const child = queryableChildren[i]
        const currentHost = normalizeUpstreamHost(child.base_url)
        if (sameHostDelayMs > 0 && currentHost !== '') {
          const prevAt = lastHostRequestAt.get(currentHost)
          if (prevAt !== undefined) {
            const remainingMs = sameHostDelayMs - (Date.now() - prevAt)
            if (remainingMs > 0) {
              await new Promise<void>((resolve) => {
                window.setTimeout(resolve, remainingMs)
              })
            }
          }
          lastHostRequestAt.set(currentHost, Date.now())
        }
        setRefreshProgress({ current: i + 1, total: queryableChildren.length })
        try {
          const response = await updateChannelBalance(child.id)
          if (response.success && response.balance !== undefined) {
            const now = Math.floor(Date.now() / 1000)
            updatedMap.set(child.id, applyBalanceUpdate(child, response, now))
            successCount += 1
            if (response.upstream_usage_synced === false) {
              usageMissingCount += 1
            }
          } else {
            failCount += 1
          }
        } catch {
          failCount += 1
        }
      }

      if (updatedMap.size > 0) {
        const nextChildren = tagRow.children.map(
          (child) => updatedMap.get(child.id) ?? child
        )
        let nextUsedQuota = 0
        let nextTodayUsedQuota = 0
        let nextUpdatedTime = tagRow.balance_updated_time
        for (const child of nextChildren) {
          nextUsedQuota += child.used_quota || 0
          nextTodayUsedQuota += child.today_used_quota || 0
          if (child.balance_updated_time > nextUpdatedTime) {
            nextUpdatedTime = child.balance_updated_time
          }
        }
        setCurrentRow({
          ...tagRow,
          balance: computeTagAggregateBalance(nextChildren),
          used_quota: nextUsedQuota,
          today_used_quota: nextTodayUsedQuota,
          balance_updated_time: nextUpdatedTime,
          children: nextChildren,
        } as TagRow)
        await queryClient.invalidateQueries({
          queryKey: channelsQueryKeys.lists(),
        })
      }

      if (successCount > 0 && failCount === 0 && usageMissingCount > 0) {
        toast.warning(
          t(
            'Balance updated, but {{count}} sub-channel(s) did not return upstream spend',
            { count: usageMissingCount }
          )
        )
      } else if (successCount > 0 && failCount === 0) {
        toast.success(t('Balance updated successfully'))
      } else if (successCount > 0) {
        toast.warning(
          t('Updated {{success}} channel(s), {{failed}} failed', {
            success: successCount,
            failed: failCount,
          })
        )
      } else {
        toast.error(t('Failed to query balance'))
      }
    } finally {
      setRefreshProgress(null)
      setIsQuerying(false)
    }
  }

  const handleRefresh = () => {
    if (isTagAggregateRow(currentRow)) {
      void handleQueryTagBalances(currentRow)
      return
    }
    void handleQuerySingleBalance()
  }

  const handleClose = () => {
    setRawResponse(null)
    setCodexUsageResponse(null)
    setRefreshProgress(null)
    props.onOpenChange(false)
  }

  const formatDate = (timestamp: number) => {
    if (!timestamp) return t('Never')
    return formatTimestampToDate(timestamp)
  }

  if (isCodex) {
    return (
      <CodexUsageDialog
        open={props.open}
        onOpenChange={(v) => {
          if (!v) handleClose()
        }}
        channelName={currentRow.name}
        channelId={currentRow.id}
        response={codexUsageResponse}
        onRefresh={handleQueryCodexUsage}
        isRefreshing={isQuerying}
      />
    )
  }

  const todayEmptyLabel = profitSummary.today.isStale
    ? t('Needs refresh today')
    : t('Not queried / Unsupported')
  const historyEmptyLabel = t('Not queried / Unsupported')

  let todaySyncLabel: string | undefined
  if (
    isTagRow &&
    profitSummary.today.syncedCount > 0 &&
    profitSummary.today.syncedCount < profitSummary.today.totalCount
  ) {
    todaySyncLabel = t('{{synced}}/{{total}} synced', {
      synced: profitSummary.today.syncedCount,
      total: profitSummary.today.totalCount,
    })
  }

  let historySyncLabel: string | undefined
  if (
    isTagRow &&
    profitSummary.history.syncedCount > 0 &&
    profitSummary.history.syncedCount < profitSummary.history.totalCount
  ) {
    historySyncLabel = t('{{synced}}/{{total}} synced', {
      synced: profitSummary.history.syncedCount,
      total: profitSummary.history.totalCount,
    })
  } else if (
    profitSummary.history.upstreamUSD !== null &&
    profitSummary.history.isStale
  ) {
    historySyncLabel = t('Contains stale upstream data')
  }

  const lastUpdatedTimestamp = Math.max(
    profitSummary.updatedTime,
    currentRow.balance_updated_time || 0
  )

  let refreshButtonLabel = t('Refresh Balance & Spend')
  if (isQuerying && refreshProgress) {
    refreshButtonLabel = t('Querying {{current}}/{{total}}...', {
      current: refreshProgress.current,
      total: refreshProgress.total,
    })
  } else if (isQuerying) {
    refreshButtonLabel = t('Querying...')
  } else if (isTagRow) {
    refreshButtonLabel = t('Refresh All Sub-channels')
  }

  return (
    <Dialog
      open={props.open}
      onOpenChange={handleClose}
      title={t('Balance & Profit')}
      description={
        <span className='inline-flex items-center gap-1.5'>
          <strong>{currentRow.name}</strong>
          {isTagAggregateRow(currentRow) && (
            <span className='text-muted-foreground text-xs'>
              ({t('{{count}} groups', { count: currentRow.children.length })})
            </span>
          )}
        </span>
      }
      maxWidth='lg'
      contentHeight='auto'
      bodyClassName='space-y-4'
      footer={
        <Button variant='outline' onClick={handleClose} disabled={isQuerying}>
          {t('Close')}
        </Button>
      }
    >
      <div className='space-y-4 py-2'>
        {rawResponse !== null ? (
          <>
            <Alert>
              <AlertTitle>{t('Balance response not recognized')}</AlertTitle>
              <AlertDescription>
                {t(
                  'The upstream response is valid JSON, but it does not match the OpenAI credit_summary format. The channel balance was not updated.'
                )}
              </AlertDescription>
            </Alert>
            <CodeBlock
              code={rawResponse}
              language='json'
              maxExpandedLines={24}
              showLineNumbers
              title={t('Upstream JSON response')}
            >
              <CodeBlockCopyButton />
            </CodeBlock>
          </>
        ) : (
          <>
            {/* Today & History Profit Cards */}
            <div className='grid grid-cols-1 gap-3 sm:grid-cols-2'>
              <ProfitPeriodCard
                title={t('Today')}
                period={profitSummary.today}
                formatAmount={formatAmount}
                formatProfit={formatProfit}
                emptyUpstreamLabel={todayEmptyLabel}
                partialSyncLabel={todaySyncLabel}
              />
              <ProfitPeriodCard
                title={t('History')}
                period={profitSummary.history}
                formatAmount={formatAmount}
                formatProfit={formatProfit}
                emptyUpstreamLabel={historyEmptyLabel}
                partialSyncLabel={historySyncLabel}
              />
            </div>

            {/* Current Balance Strip */}
            <div className='bg-muted/30 flex flex-wrap items-center justify-between gap-2 rounded-lg border px-3.5 py-2.5'>
              <div className='flex items-center gap-2'>
                <IconBadge tone='success' size='xs'>
                  <DollarSign />
                </IconBadge>
                <span className='text-muted-foreground text-xs'>
                  {t('Current Balance')}
                </span>
                <span className='text-base font-bold tabular-nums'>
                  {formatAmount(currentRow.balance)}
                </span>
              </div>
              <div className='text-muted-foreground text-xs'>
                {t('Last updated:')} {formatDate(lastUpdatedTimestamp)}
              </div>
            </div>

            {/* Sub-channel Breakdown for Multi-Group Tag Rows */}
            {isTagAggregateRow(currentRow) &&
              currentRow.children.length > 0 && (
                <div className='space-y-1.5'>
                  <div className='text-muted-foreground text-xs font-medium'>
                    {t('Sub-channel Breakdown')}
                  </div>
                  <div className='max-h-48 divide-y overflow-y-auto rounded-lg border text-xs'>
                    {currentRow.children.map((child) => {
                      const childProfit = computeChannelProfit(
                        child,
                        quotaPerUnit
                      )
                      return (
                        <div
                          key={child.id}
                          className='flex items-center justify-between gap-3 px-3 py-2 tabular-nums'
                        >
                          <span className='min-w-0 flex-1 truncate font-medium'>
                            {child.name}
                          </span>
                          <div className='flex shrink-0 items-center gap-3'>
                            <span className='text-muted-foreground'>
                              {t('Today')}{' '}
                              <span
                                className={cn(
                                  'font-medium',
                                  getProfitToneClass(
                                    childProfit.today.profitUSD
                                  )
                                )}
                              >
                                {childProfit.today.profitUSD !== null
                                  ? formatProfit(childProfit.today.profitUSD)
                                  : '-'}
                              </span>
                            </span>
                            <span className='text-muted-foreground'>
                              {t('History')}{' '}
                              <span
                                className={cn(
                                  'font-medium',
                                  getProfitToneClass(
                                    childProfit.history.profitUSD
                                  )
                                )}
                              >
                                {childProfit.history.profitUSD !== null
                                  ? formatProfit(childProfit.history.profitUSD)
                                  : '-'}
                              </span>
                            </span>
                          </div>
                        </div>
                      )
                    })}
                  </div>
                </div>
              )}
          </>
        )}

        {/* Refresh Button */}
        <Button
          className='w-full'
          onClick={handleRefresh}
          disabled={isQuerying}
        >
          {isQuerying ? (
            <Loader2 className='mr-2 h-4 w-4 animate-spin' />
          ) : (
            <RefreshCw className='mr-2 h-4 w-4' />
          )}
          {refreshButtonLabel}
        </Button>
      </div>
    </Dialog>
  )
}
