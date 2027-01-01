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
import { useQuery, useQueryClient } from '@tanstack/react-query'
import {
  ChevronDown,
  ChevronRight,
  DollarSign,
  Loader2,
  RefreshCw,
  SlidersHorizontal,
} from 'lucide-react'
import { Fragment, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { StaticDataTable } from '@/components/data-table'
import { ErrorState } from '@/components/error-state'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Separator } from '@/components/ui/separator'
import { Skeleton } from '@/components/ui/skeleton'
import {
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { updateChannelBalance } from '@/features/channels/api'
import { CHANNEL_STATUS } from '@/features/channels/constants'
import {
  aggregateChannelsByTag,
  channelsQueryKeys,
  computeChannelProfit,
  computeTagAggregateBalance,
  formatSignedCurrencyFromUSD,
  getProfitToneClass,
  isMultiKeyChannel,
  isTagAggregateRow,
  isUpstreamUsageFreshToday,
  type ChannelProfitPeriod,
  type ChannelProfitSummary,
  type TagRow,
} from '@/features/channels/lib'
import type { Channel } from '@/features/channels/types'
import { PanelWrapper } from '@/features/dashboard/components/ui/panel-wrapper'
import { toIntlLocale } from '@/i18n/languages'
import { formatCurrencyFromUSD, getCurrencyLabel } from '@/lib/currency'
import { formatTimestampToDate } from '@/lib/format'
import { handleServerError } from '@/lib/handle-server-error'
import { cn } from '@/lib/utils'
import {
  DEFAULT_CURRENCY_CONFIG,
  useSystemConfigStore,
} from '@/stores/system-config-store'

import {
  getAdminOperationsChannelProfit,
  updateAdminOperationsChannelProfitConfig,
} from '../api'
import type {
  AdminOperationsChannelProfitData,
  AdminOperationsChannelProfitItem,
} from '../types'
import { ChannelProfitConfigDialog } from './channel-profit-config-dialog'

type ProfitFilterTab = 'all' | 'synced' | 'stale'

const DEFAULT_SAME_HOST_SYNC_DELAY_MS = 1200
const SUB2API_CHANNEL_TYPE = 59
const NEWAPI_CHANNEL_TYPE = 60

interface ChannelProfitPanelProps {
  tzOffsetMinutes: number
  sameHostSyncDelayMs?: number
}

interface ComputedChannelRow {
  key: string
  row: Channel | TagRow
  profit: ChannelProfitSummary
  queryableChannels: Channel[]
  isTag: boolean
}

function normalizeUpstreamHost(baseUrl: string | null | undefined): string {
  return (baseUrl ?? '').trim().replace(/\/+$/, '').toLowerCase()
}

function toChannelModel(item: AdminOperationsChannelProfitItem): Channel {
  return {
    id: item.id,
    type: item.type,
    key: '',
    status: item.status,
    name: item.name,
    created_time: 0,
    test_time: 0,
    response_time: 0,
    base_url: item.base_url ?? undefined,
    other: '',
    balance: item.balance,
    balance_updated_time: item.balance_updated_time,
    upstream_used: item.upstream_used,
    upstream_today_used: item.upstream_today_used,
    upstream_used_updated_time: item.upstream_used_updated_time,
    models: '',
    group: item.group,
    used_quota: item.used_quota,
    today_used_quota: item.today_used_quota,
    other_info: '',
    tag: item.tag ?? undefined,
    remark: '',
    max_input_tokens: 0,
    channel_info: {
      is_multi_key: item.is_multi_key,
      multi_key_size: 0,
      multi_key_polling_index: 0,
      multi_key_mode: 'random',
    },
    settings: '{}',
  }
}

function isSpendSyncCandidate(channel: Channel): boolean {
  if (channel.status !== CHANNEL_STATUS.ENABLED || isMultiKeyChannel(channel)) {
    return false
  }
  return (
    channel.type === SUB2API_CHANNEL_TYPE ||
    channel.type === NEWAPI_CHANNEL_TYPE ||
    channel.upstream_used != null ||
    channel.upstream_today_used != null
  )
}

function computeGlobalSummary(
  channels: Channel[],
  quotaPerUnit: number
): ChannelProfitSummary {
  const unit = quotaPerUnit > 0 ? quotaPerUnit : 500_000
  const nowMs = Date.now()
  let historySiteQuota = 0
  let historyMatchedSiteQuota = 0
  let historyUpstream = 0
  let historySyncedCount = 0
  let historyHasStale = false

  let todaySiteQuota = 0
  let todayMatchedSiteQuota = 0
  let todayUpstream = 0
  let todaySyncedCount = 0
  let todayHasStale = false
  let updatedTime = 0

  for (const ch of channels) {
    const childHistoryQuota = ch.used_quota || 0
    const childTodayQuota = ch.today_used_quota || 0
    const childUpdated = ch.upstream_used_updated_time || 0

    historySiteQuota += childHistoryQuota
    todaySiteQuota += childTodayQuota
    if (childUpdated > updatedTime) {
      updatedTime = childUpdated
    }

    if (
      typeof ch.upstream_used === 'number' &&
      Number.isFinite(ch.upstream_used) &&
      ch.upstream_used >= 0
    ) {
      historyUpstream += ch.upstream_used
      historyMatchedSiteQuota += childHistoryQuota
      historySyncedCount += 1
      if (!isUpstreamUsageFreshToday(childUpdated, nowMs)) {
        historyHasStale = true
      }
    }

    if (
      typeof ch.upstream_today_used === 'number' &&
      Number.isFinite(ch.upstream_today_used) &&
      ch.upstream_today_used >= 0
    ) {
      if (isUpstreamUsageFreshToday(childUpdated, nowMs)) {
        todayUpstream += ch.upstream_today_used
        todayMatchedSiteQuota += childTodayQuota
        todaySyncedCount += 1
      } else {
        todayHasStale = true
      }
    }
  }

  const historySiteUSD = historySiteQuota / unit
  const historyMatchedSiteUSD = historyMatchedSiteQuota / unit
  const historyUpstreamUSD = historySyncedCount > 0 ? historyUpstream : null
  const historyProfitUSD =
    historyUpstreamUSD !== null
      ? historyMatchedSiteUSD - historyUpstreamUSD
      : null

  const todaySiteUSD = todaySiteQuota / unit
  const todayMatchedSiteUSD = todayMatchedSiteQuota / unit
  const todayUpstreamUSD = todaySyncedCount > 0 ? todayUpstream : null
  const todayProfitUSD =
    todayUpstreamUSD !== null ? todayMatchedSiteUSD - todayUpstreamUSD : null

  return {
    today: {
      siteUSD: todaySiteUSD,
      upstreamUSD: todayUpstreamUSD,
      matchedSiteUSD: todayMatchedSiteUSD,
      profitUSD: todayProfitUSD,
      syncedCount: todaySyncedCount,
      totalCount: channels.length,
      isStale: todaySyncedCount === 0 && todayHasStale,
    },
    history: {
      siteUSD: historySiteUSD,
      upstreamUSD: historyUpstreamUSD,
      matchedSiteUSD: historyMatchedSiteUSD,
      profitUSD: historyProfitUSD,
      syncedCount: historySyncedCount,
      totalCount: channels.length,
      isStale: historyHasStale,
    },
    updatedTime,
  }
}

function SummaryPeriodCard(props: {
  title: string
  period: ChannelProfitPeriod
  formatAmount: (amountUSD: number) => string
  formatProfit: (profitUSD: number) => string
  emptyUpstreamLabel: string
  statusBadge?: string
  staleHint?: string
  loading?: boolean
}) {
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
    <div className='bg-muted/35 flex flex-col gap-2.5 rounded-xl border p-3.5'>
      <div className='flex flex-wrap items-center justify-between gap-2'>
        <span className='text-sm font-semibold'>{props.title}</span>
        <div className='flex items-center gap-1.5'>
          {props.staleHint && (
            <Badge
              variant='outline'
              className='text-warning border-warning/40 text-[10px]'
            >
              {props.staleHint}
            </Badge>
          )}
          {props.statusBadge && (
            <Badge variant='secondary' className='text-[11px] tabular-nums'>
              {props.statusBadge}
            </Badge>
          )}
        </div>
      </div>

      {props.loading ? (
        <div className='space-y-2'>
          <Skeleton className='h-4 w-32' />
          <Skeleton className='h-4 w-28' />
          <Skeleton className='h-6 w-24' />
        </div>
      ) : (
        <>
          <dl className='space-y-1 text-xs tabular-nums'>
            <div className='flex items-center justify-between gap-2'>
              <dt className='text-muted-foreground'>{siteSoldLabel}</dt>
              <dd className='font-mono font-medium'>
                {props.formatAmount(displayedSiteUSD)}
              </dd>
            </div>
            <div className='flex items-center justify-between gap-2'>
              <dt className='text-muted-foreground'>{t('Upstream Spent')}</dt>
              <dd
                className={cn(
                  'font-mono',
                  props.period.upstreamUSD !== null
                    ? 'font-medium'
                    : 'text-muted-foreground'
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
                'font-mono text-lg font-bold tracking-tight',
                getProfitToneClass(props.period.profitUSD)
              )}
            >
              {profitDisplay}
            </span>
          </div>

          {isPartialSync && (
            <div className='text-muted-foreground flex items-center justify-between gap-2 text-[11px] tabular-nums'>
              <span>{t('All Channels Sold')}</span>
              <span className='font-mono'>
                {props.formatAmount(props.period.siteUSD)}
              </span>
            </div>
          )}
        </>
      )}
    </div>
  )
}

function PeriodCell(props: {
  period: ChannelProfitPeriod
  formatAmount: (amountUSD: number) => string
  formatProfit: (profitUSD: number) => string
  showStaleHint?: boolean
}) {
  const { t } = useTranslation()
  const isPartial =
    props.period.syncedCount > 0 &&
    props.period.syncedCount < props.period.totalCount
  const siteUSD = isPartial ? props.period.matchedSiteUSD : props.period.siteUSD
  const profitText =
    props.period.profitUSD !== null
      ? props.formatProfit(props.period.profitUSD)
      : '-'

  return (
    <div className='flex flex-col items-end gap-0.5 tabular-nums'>
      <div className='flex items-center gap-1.5'>
        {isPartial && (
          <span className='text-muted-foreground text-[10px]'>
            {props.period.syncedCount}/{props.period.totalCount}
          </span>
        )}
        <span
          className={cn(
            'font-mono text-xs font-semibold',
            getProfitToneClass(props.period.profitUSD)
          )}
        >
          {profitText}
        </span>
      </div>
      <div className='text-muted-foreground font-mono text-[11px]'>
        {t('Sold')} {props.formatAmount(siteUSD)} / {t('Upstream')}{' '}
        {props.period.upstreamUSD !== null
          ? props.formatAmount(props.period.upstreamUSD)
          : '-'}
      </div>
      {props.showStaleHint &&
        props.period.upstreamUSD !== null &&
        props.period.isStale && (
          <span className='text-warning text-[10px]'>
            {t('Contains stale upstream data')}
          </span>
        )}
    </div>
  )
}

export function ChannelProfitPanel(props: ChannelProfitPanelProps) {
  const { t, i18n } = useTranslation()
  const queryClient = useQueryClient()
  const locale = toIntlLocale(i18n.resolvedLanguage || i18n.language)
  const quotaPerUnit = useSystemConfigStore(
    (s) =>
      s.config?.currency?.quotaPerUnit ?? DEFAULT_CURRENCY_CONFIG.quotaPerUnit
  )
  const currencyLabel = getCurrencyLabel()
  const tokenSuffix = currencyLabel === 'Tokens' ? ' Tokens' : ''

  const [filterTab, setFilterTab] = useState<ProfitFilterTab>('all')
  const [expandedKeys, setExpandedKeys] = useState<Record<string, boolean>>({})
  const [configOpen, setConfigOpen] = useState(false)
  const [savingConfig, setSavingConfig] = useState(false)
  const [syncingKey, setSyncingKey] = useState<string | null>(null)
  const [syncProgress, setSyncProgress] = useState<{
    current: number
    total: number
  } | null>(null)

  const query = useQuery({
    queryKey: ['admin-operations-channel-profit', props.tzOffsetMinutes],
    queryFn: () =>
      getAdminOperationsChannelProfit({
        tzOffsetMinutes: props.tzOffsetMinutes,
      }),
    staleTime: 60_000,
  })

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

  const rawChannels = useMemo(
    () => (query.data?.channels ?? []).map(toChannelModel),
    [query.data?.channels]
  )

  const configuredChannelIds = useMemo(
    () => query.data?.selected_channel_ids ?? [],
    [query.data?.selected_channel_ids]
  )

  const hasCustomSelection = configuredChannelIds.length > 0

  const activeChannels = useMemo(() => {
    if (!hasCustomSelection) {
      return rawChannels
    }
    const idSet = new Set(configuredChannelIds)
    return rawChannels.filter((ch) => idSet.has(ch.id))
  }, [configuredChannelIds, hasCustomSelection, rawChannels])

  const globalSummary = useMemo(
    () => computeGlobalSummary(activeChannels, quotaPerUnit),
    [activeChannels, quotaPerUnit]
  )

  const totalBalanceUSD = useMemo(
    () => computeTagAggregateBalance(activeChannels),
    [activeChannels]
  )

  const computedRows = useMemo<ComputedChannelRow[]>(() => {
    const aggregated = aggregateChannelsByTag(activeChannels)
    const rows = aggregated.map((row) => {
      const isTag = isTagAggregateRow(row)
      const key = isTag ? `tag:${row.tag}` : `channel:${row.id}`
      let queryableChannels: Channel[] = []
      if (isTag) {
        queryableChannels = row.children.filter(
          (child) =>
            child.status === CHANNEL_STATUS.ENABLED && !isMultiKeyChannel(child)
        )
      } else if (
        row.status === CHANNEL_STATUS.ENABLED &&
        !isMultiKeyChannel(row)
      ) {
        queryableChannels = [row]
      }
      return {
        key,
        row,
        profit: computeChannelProfit(row, quotaPerUnit),
        queryableChannels,
        isTag,
      }
    })

    rows.sort((a, b) => {
      const aTodayRank = a.profit.today.profitUSD !== null ? 1 : 0
      const bTodayRank = b.profit.today.profitUSD !== null ? 1 : 0
      if (aTodayRank !== bTodayRank) return bTodayRank - aTodayRank

      const aHistRank = a.profit.history.profitUSD !== null ? 1 : 0
      const bHistRank = b.profit.history.profitUSD !== null ? 1 : 0
      if (aHistRank !== bHistRank) return bHistRank - aHistRank

      if (a.profit.today.siteUSD !== b.profit.today.siteUSD) {
        return b.profit.today.siteUSD - a.profit.today.siteUSD
      }
      return b.profit.history.siteUSD - a.profit.history.siteUSD
    })

    return rows
  }, [activeChannels, quotaPerUnit])

  const filteredRows = useMemo(() => {
    if (filterTab === 'synced') {
      return computedRows.filter(
        (item) =>
          item.profit.today.upstreamUSD !== null ||
          item.profit.history.upstreamUSD !== null
      )
    }
    if (filterTab === 'stale') {
      return computedRows.filter((item) => {
        if (item.queryableChannels.length === 0) return false
        return item.profit.today.syncedCount < item.profit.today.totalCount
      })
    }
    return computedRows
  }, [computedRows, filterTab])

  const batchSyncCandidates = useMemo(
    () => activeChannels.filter(isSpendSyncCandidate),
    [activeChannels]
  )

  const handleSaveChannelConfig = async (channelIds: number[]) => {
    setSavingConfig(true)
    try {
      const savedIds =
        await updateAdminOperationsChannelProfitConfig(channelIds)
      queryClient.setQueryData<AdminOperationsChannelProfitData>(
        ['admin-operations-channel-profit', props.tzOffsetMinutes],
        (prev) => (prev ? { ...prev, selected_channel_ids: savedIds } : prev)
      )
      toast.success(t('Channel profit filter saved'))
      setConfigOpen(false)
    } catch (error: unknown) {
      handleServerError(error, t('Failed to save configuration'))
    } finally {
      setSavingConfig(false)
    }
  }

  const syncChannels = async (targets: Channel[], targetKey: string) => {
    if (targets.length === 0) {
      toast.error(t('No queryable enabled channels'))
      return
    }

    const sameHostDelayMs =
      props.sameHostSyncDelayMs ?? DEFAULT_SAME_HOST_SYNC_DELAY_MS
    setSyncingKey(targetKey)
    setSyncProgress({ current: 0, total: targets.length })
    let successCount = 0
    let failCount = 0
    let usageMissingCount = 0
    const lastHostRequestAt = new Map<string, number>()

    try {
      for (let i = 0; i < targets.length; i += 1) {
        const channel = targets[i]
        const host = normalizeUpstreamHost(channel.base_url)
        if (sameHostDelayMs > 0 && host !== '') {
          const prevAt = lastHostRequestAt.get(host)
          if (prevAt !== undefined) {
            const remainingMs = sameHostDelayMs - (Date.now() - prevAt)
            if (remainingMs > 0) {
              await new Promise<void>((resolve) => {
                window.setTimeout(resolve, remainingMs)
              })
            }
          }
          lastHostRequestAt.set(host, Date.now())
        }
        setSyncProgress({ current: i + 1, total: targets.length })
        try {
          const response = await updateChannelBalance(channel.id)
          if (response.success && response.balance !== undefined) {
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

      if (successCount > 0) {
        await queryClient.invalidateQueries({
          queryKey: ['admin-operations-channel-profit'],
        })
        await queryClient.invalidateQueries({
          queryKey: channelsQueryKeys.lists(),
        })
      }

      if (successCount > 0 && failCount === 0 && usageMissingCount > 0) {
        if (targets.length === 1) {
          toast.warning(
            t('Balance updated, but upstream spend was not returned')
          )
        } else {
          toast.warning(
            t(
              'Balance updated, but {{count}} sub-channel(s) did not return upstream spend',
              { count: usageMissingCount }
            )
          )
        }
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
      setSyncProgress(null)
      setSyncingKey(null)
    }
  }

  const toggleExpand = (key: string) => {
    setExpandedKeys((prev) => ({ ...prev, [key]: !prev[key] }))
  }

  const loading = query.isPending && !query.data
  const isBusy = syncingKey !== null

  const todaySyncBadge =
    globalSummary.today.totalCount > 0
      ? t('{{synced}}/{{total}} synced', {
          synced: globalSummary.today.syncedCount,
          total: globalSummary.today.totalCount,
        })
      : undefined

  const historySyncBadge =
    globalSummary.history.totalCount > 0
      ? t('{{synced}}/{{total}} synced', {
          synced: globalSummary.history.syncedCount,
          total: globalSummary.history.totalCount,
        })
      : undefined

  let batchSyncLabel = t('Sync Upstream Spend')
  if (syncingKey === '__all__' && syncProgress) {
    batchSyncLabel = t('Syncing {{current}}/{{total}}...', {
      current: syncProgress.current,
      total: syncProgress.total,
    })
  }

  const headerActions = (
    <div className='flex flex-wrap items-center gap-2'>
      <Tabs
        value={filterTab}
        onValueChange={(value) => setFilterTab(value as ProfitFilterTab)}
      >
        <TabsList>
          <TabsTrigger value='all' className='px-2 text-xs'>
            {t('All')}
          </TabsTrigger>
          <TabsTrigger value='synced' className='px-2 text-xs'>
            {t('Synced')}
          </TabsTrigger>
          <TabsTrigger value='stale' className='px-2 text-xs'>
            {t('Needs Sync Today')}
          </TabsTrigger>
        </TabsList>
      </Tabs>
      <Button
        variant='outline'
        size='sm'
        onClick={() => setConfigOpen(true)}
        disabled={loading || isBusy || rawChannels.length === 0}
      >
        <SlidersHorizontal data-icon='inline-start' />
        {t('Configure Channels')}
        {hasCustomSelection && (
          <Badge variant='secondary' className='ml-1 px-1.5 text-[10px]'>
            {activeChannels.length}
          </Badge>
        )}
      </Button>
      <Button
        variant='outline'
        size='sm'
        onClick={() => void syncChannels(batchSyncCandidates, '__all__')}
        disabled={loading || isBusy || batchSyncCandidates.length === 0}
      >
        {syncingKey === '__all__' ? (
          <Loader2 data-icon='inline-start' className='animate-spin' />
        ) : (
          <RefreshCw data-icon='inline-start' />
        )}
        {batchSyncLabel}
      </Button>
    </div>
  )

  const renderChannelTable = () => {
    if (loading) {
      return (
        <div className='space-y-2'>
          <Skeleton className='h-10 w-full' />
          <Skeleton className='h-10 w-full' />
          <Skeleton className='h-10 w-full' />
        </div>
      )
    }

    if (filteredRows.length === 0) {
      return (
        <div className='text-muted-foreground flex h-24 items-center justify-center rounded-lg border border-dashed text-xs'>
          {t('No channels match this filter')}
        </div>
      )
    }

    return (
      <StaticDataTable
        className='max-h-96 overflow-auto rounded-lg border'
        containerProps={{
          tabIndex: 0,
          role: 'region',
          'aria-label': t('Channel Profit Summary'),
        }}
        tableProps={{ withContainer: false }}
      >
        <TableHeader className='bg-background/95 sticky top-0 z-10 backdrop-blur-xs'>
          <TableRow>
            <TableHead>{t('Channel')}</TableHead>
            <TableHead className='text-right'>{t('Balance')}</TableHead>
            <TableHead className='text-right'>{t('Today')}</TableHead>
            <TableHead className='text-right'>{t('History')}</TableHead>
            <TableHead className='text-right'>{t('Upstream Sync')}</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {filteredRows.map((item) => {
            const isExpanded = Boolean(expandedKeys[item.key])
            const rowSyncing = syncingKey === item.key
            const canSyncRow = item.queryableChannels.length > 0
            const rowUpdatedTime = item.profit.updatedTime

            return (
              <Fragment key={item.key}>
                <TableRow>
                  <TableCell>
                    <div className='flex items-center gap-1.5'>
                      {item.isTag ? (
                        <Button
                          type='button'
                          variant='ghost'
                          size='sm'
                          onClick={() => toggleExpand(item.key)}
                          aria-expanded={isExpanded}
                          aria-label={
                            isExpanded
                              ? t('Collapse sub-channels for {{name}}', {
                                  name: item.row.name,
                                })
                              : t('Expand sub-channels for {{name}}', {
                                  name: item.row.name,
                                })
                          }
                          className='-ml-1.5 h-auto gap-1.5 px-1.5 py-0.5 font-medium'
                        >
                          {isExpanded ? (
                            <ChevronDown className='size-3.5 shrink-0' />
                          ) : (
                            <ChevronRight className='size-3.5 shrink-0' />
                          )}
                          <span
                            className='max-w-44 truncate'
                            title={item.row.name}
                          >
                            {item.row.name}
                          </span>
                          <Badge variant='secondary' className='text-[10px]'>
                            {t('{{count}} groups', {
                              count: (item.row as TagRow).children.length,
                            })}
                          </Badge>
                        </Button>
                      ) : (
                        <>
                          <span
                            className='max-w-44 truncate font-medium'
                            title={item.row.name}
                          >
                            {item.row.name}
                          </span>
                          <span className='text-muted-foreground font-mono text-[11px]'>
                            #{item.row.id}
                          </span>
                          {item.row.status !== CHANNEL_STATUS.ENABLED && (
                            <Badge
                              variant='outline'
                              className='text-muted-foreground text-[10px]'
                            >
                              {t('Disabled')}
                            </Badge>
                          )}
                        </>
                      )}
                    </div>
                  </TableCell>
                  <TableCell className='text-right font-mono text-xs tabular-nums'>
                    {formatAmount(item.row.balance)}
                  </TableCell>
                  <TableCell className='text-right'>
                    <PeriodCell
                      period={item.profit.today}
                      formatAmount={formatAmount}
                      formatProfit={formatProfit}
                    />
                  </TableCell>
                  <TableCell className='text-right'>
                    <PeriodCell
                      period={item.profit.history}
                      formatAmount={formatAmount}
                      formatProfit={formatProfit}
                      showStaleHint
                    />
                  </TableCell>
                  <TableCell className='text-right'>
                    <div className='flex items-center justify-end gap-1.5'>
                      <span className='text-muted-foreground font-mono text-[11px] tabular-nums'>
                        {rowUpdatedTime > 0
                          ? formatTimestampToDate(rowUpdatedTime)
                          : t('Not synced')}
                      </span>
                      {canSyncRow && (
                        <Button
                          type='button'
                          variant='ghost'
                          size='icon-xs'
                          onClick={() =>
                            void syncChannels(item.queryableChannels, item.key)
                          }
                          disabled={isBusy}
                          aria-label={t('Sync upstream spend for {{name}}', {
                            name: item.row.name,
                          })}
                        >
                          <RefreshCw
                            className={cn(
                              'size-3.5',
                              rowSyncing && 'animate-spin'
                            )}
                          />
                        </Button>
                      )}
                    </div>
                  </TableCell>
                </TableRow>

                {item.isTag &&
                  isExpanded &&
                  (item.row as TagRow).children.map((child) => {
                    const childProfit = computeChannelProfit(
                      child,
                      quotaPerUnit
                    )
                    const childKey = `channel:${child.id}`
                    const childCanSync =
                      child.status === CHANNEL_STATUS.ENABLED &&
                      !isMultiKeyChannel(child)

                    return (
                      <TableRow key={childKey} className='bg-muted/20 text-xs'>
                        <TableCell className='pl-9'>
                          <div className='flex items-center gap-1.5'>
                            <span
                              className='max-w-40 truncate font-medium'
                              title={child.name}
                            >
                              {child.name}
                            </span>
                            <span className='text-muted-foreground font-mono text-[11px]'>
                              #{child.id}
                            </span>
                            {child.status !== CHANNEL_STATUS.ENABLED && (
                              <Badge
                                variant='outline'
                                className='text-muted-foreground text-[10px]'
                              >
                                {t('Disabled')}
                              </Badge>
                            )}
                          </div>
                        </TableCell>
                        <TableCell className='text-right font-mono text-xs tabular-nums'>
                          {formatAmount(child.balance)}
                        </TableCell>
                        <TableCell className='text-right'>
                          <PeriodCell
                            period={childProfit.today}
                            formatAmount={formatAmount}
                            formatProfit={formatProfit}
                          />
                        </TableCell>
                        <TableCell className='text-right'>
                          <PeriodCell
                            period={childProfit.history}
                            formatAmount={formatAmount}
                            formatProfit={formatProfit}
                            showStaleHint
                          />
                        </TableCell>
                        <TableCell className='text-right'>
                          <div className='flex items-center justify-end gap-1.5'>
                            <span className='text-muted-foreground font-mono text-[11px] tabular-nums'>
                              {childProfit.updatedTime > 0
                                ? formatTimestampToDate(childProfit.updatedTime)
                                : t('Not synced')}
                            </span>
                            {childCanSync && (
                              <Button
                                type='button'
                                variant='ghost'
                                size='icon-xs'
                                onClick={() =>
                                  void syncChannels([child], childKey)
                                }
                                disabled={isBusy}
                                aria-label={t(
                                  'Sync upstream spend for {{name}}',
                                  { name: child.name }
                                )}
                              >
                                <RefreshCw
                                  className={cn(
                                    'size-3.5',
                                    syncingKey === childKey && 'animate-spin'
                                  )}
                                />
                              </Button>
                            )}
                          </div>
                        </TableCell>
                      </TableRow>
                    )
                  })}
              </Fragment>
            )
          })}
        </TableBody>
      </StaticDataTable>
    )
  }

  return (
    <PanelWrapper
      title={t('Channel Profit Summary')}
      description={t('Cached channel sales vs. synced upstream spend')}
      headerActions={headerActions}
      contentClassName='space-y-4 p-4 sm:p-5'
    >
      {query.isError && !query.data ? (
        <ErrorState
          title={t('Failed to load channel profit summary')}
          onRetry={() => void query.refetch()}
        />
      ) : (
        <>
          <div className='grid grid-cols-1 gap-3 md:grid-cols-2'>
            <SummaryPeriodCard
              title={t('Today')}
              period={globalSummary.today}
              formatAmount={formatAmount}
              formatProfit={formatProfit}
              emptyUpstreamLabel={
                globalSummary.today.isStale
                  ? t('Needs refresh today')
                  : t('Not queried / Unsupported')
              }
              statusBadge={todaySyncBadge}
              loading={loading}
            />
            <SummaryPeriodCard
              title={t('History')}
              period={globalSummary.history}
              formatAmount={formatAmount}
              formatProfit={formatProfit}
              emptyUpstreamLabel={t('Not queried / Unsupported')}
              statusBadge={historySyncBadge}
              staleHint={
                globalSummary.history.upstreamUSD !== null &&
                globalSummary.history.isStale
                  ? t('Contains stale upstream data')
                  : undefined
              }
              loading={loading}
            />
          </div>

          {!loading && rawChannels.length > 0 && (
            <div className='bg-muted/25 flex flex-wrap items-center justify-between gap-2 rounded-lg border px-3.5 py-2 text-xs'>
              <div className='flex flex-wrap items-center gap-2 tabular-nums'>
                <div className='flex items-center gap-1.5'>
                  <DollarSign
                    className='text-success size-3.5 shrink-0'
                    aria-hidden='true'
                  />
                  <span className='text-muted-foreground'>
                    {t('Total Channel Balance')}
                  </span>
                  <span className='font-mono font-semibold'>
                    {formatAmount(totalBalanceUSD)}
                  </span>
                </div>
                {hasCustomSelection && (
                  <Badge variant='secondary' className='text-[10px]'>
                    {t('Tracking {{count}} selected channel(s)', {
                      count: activeChannels.length,
                    })}
                  </Badge>
                )}
              </div>
              <span className='text-muted-foreground tabular-nums'>
                {t('Last updated:')}{' '}
                {globalSummary.updatedTime > 0
                  ? formatTimestampToDate(globalSummary.updatedTime)
                  : t('Not synced')}
              </span>
            </div>
          )}

          {renderChannelTable()}
        </>
      )}
      <ChannelProfitConfigDialog
        open={configOpen}
        onOpenChange={setConfigOpen}
        channels={rawChannels}
        selectedIds={configuredChannelIds}
        saving={savingConfig}
        onSave={handleSaveChannelConfig}
      />
    </PanelWrapper>
  )
}
