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
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useVirtualizer } from '@tanstack/react-virtual'
import {
  BrainCircuit,
  Clock,
  Loader2,
  Play,
  RefreshCw,
  Search,
  Settings2,
} from 'lucide-react'
import {
  type ReactNode,
  useCallback,
  useDeferredValue,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { ConfirmDialog } from '@/components/confirm-dialog'
import { CopyButton } from '@/components/copy-button'
import { EmptyState } from '@/components/empty-state'
import { ErrorState } from '@/components/error-state'
import { LoadingState } from '@/components/loading-state'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { useMediaQuery } from '@/hooks/use-media-query'
import { handleServerError } from '@/lib/handle-server-error'
import { ROLE } from '@/lib/roles'
import { cn } from '@/lib/utils'
import { useAuthStore } from '@/stores/auth-store'

import {
  deleteIQCheckResult,
  getIQCheckResults,
  triggerIQCheckRun,
} from './api'
import { IQCheckConfigDialog } from './components/iq-check-config-dialog'
import { IQCheckGroupRow } from './components/iq-check-group-row'
import { IQCheckPreviewDialog } from './components/iq-check-preview-dialog'
import {
  IQ_CHECK_DEFAULT_WINDOW_HOURS,
  IQ_CHECK_MAX_WINDOW_HOURS,
  IQ_CHECK_PAGE_SIZE,
  IQ_CHECK_RETENTION_DAYS,
} from './constants'
import { formatIntervalSummary } from './lib/sandbox'
import {
  createObserveNonZeroElementRect,
  getVirtualTrackPadding,
  measureElementWithFallback,
} from './lib/virtualization'
import type { IQCheckResultItem } from './types'

const ROW_HEIGHT_COMPACT_PX = 372
const ROW_HEIGHT_DESKTOP_PX = 398
const ROW_GAP_PX = 24
const VERTICAL_FALLBACK_RECT = { width: 1200, height: 900 }
const observeVerticalListRect = createObserveNonZeroElementRect<HTMLDivElement>(
  VERTICAL_FALLBACK_RECT
)

export function IQCheck() {
  const { t } = useTranslation()
  const queryClient = useQueryClient()
  const user = useAuthStore((s) => s.auth.user)
  const isAdmin = (user?.role ?? 0) >= ROLE.ADMIN
  const isCompactViewport = useMediaQuery('(max-width: 639px)')
  const scrollContainerRef = useRef<HTMLDivElement>(null)
  const groupScrollPositionsRef = useRef<Map<string, number>>(new Map())

  const [windowHours, setWindowHours] = useState<number>(
    IQ_CHECK_DEFAULT_WINDOW_HOURS
  )
  const [selectedGroup, setSelectedGroup] = useState<string>('all')
  const [keyword, setKeyword] = useState('')
  const deferredKeyword = useDeferredValue(keyword)
  const [includeFailed, setIncludeFailed] = useState(false)
  const [page, setPage] = useState(1)

  const [configOpen, setConfigOpen] = useState(false)
  const [previewItem, setPreviewItem] = useState<IQCheckResultItem | null>(null)
  const [deletingItem, setDeletingItem] = useState<IQCheckResultItem | null>(
    null
  )

  const resultsQuery = useQuery({
    queryKey: [
      'iq-check-results',
      windowHours,
      selectedGroup,
      deferredKeyword,
      isAdmin && includeFailed,
      page,
    ],
    staleTime: 15_000,
    refetchInterval: (query) => {
      const status = query.state.data?.summary.active_task?.status
      if (status === 'pending' || status === 'running') {
        return 3000
      }
      return false
    },
    queryFn: () =>
      getIQCheckResults({
        hours: windowHours,
        group: selectedGroup,
        keyword: deferredKeyword,
        includeFailed: isAdmin && includeFailed,
        page,
        pageSize: IQ_CHECK_PAGE_SIZE,
      }),
  })

  const runMutation = useMutation({
    mutationFn: () => triggerIQCheckRun(),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ['iq-check-results'] })
      toast.success(t('IQ check task started'))
    },
    onError: (error) => {
      handleServerError(error, t('Failed to start IQ check'))
    },
  })

  const deleteMutation = useMutation({
    mutationFn: (id: number) => deleteIQCheckResult(id),
    onSuccess: async (_, deletedId) => {
      if (previewItem?.id === deletedId) {
        setPreviewItem(null)
      }
      setDeletingItem(null)
      await queryClient.invalidateQueries({ queryKey: ['iq-check-results'] })
      toast.success(t('IQ check result deleted'))
    },
    onError: (error) => {
      handleServerError(error, t('Failed to delete IQ check result'))
    },
  })

  const data = resultsQuery.data
  const items = useMemo(() => data?.items ?? [], [data?.items])
  const total = data?.total ?? 0
  const retentionDays = data?.retention_days ?? IQ_CHECK_RETENTION_DAYS
  const summary = data?.summary
  const activeTask = summary?.active_task ?? null
  const isTaskActive =
    activeTask?.status === 'pending' || activeTask?.status === 'running'
  const totalPages = Math.max(1, Math.ceil(total / IQ_CHECK_PAGE_SIZE))

  const groupedRows = useMemo(() => {
    const map = new Map<
      string,
      {
        groupName: string
        groupDescription?: string
        items: IQCheckResultItem[]
      }
    >()
    for (const item of items) {
      const key = item.group_name || 'default'
      const existing = map.get(key)
      if (existing) {
        existing.items.push(item)
        if (!existing.groupDescription && item.group_description) {
          existing.groupDescription = item.group_description
        }
      } else {
        map.set(key, {
          groupName: key,
          groupDescription: item.group_description,
          items: [item],
        })
      }
    }
    return [...map.values()]
  }, [items])

  const groupOptions = useMemo(
    () => [
      { value: 'all', label: t('All groups') },
      ...(data?.groups ?? []).map((entry) => ({
        value: entry.group,
        label: entry.description
          ? `${entry.group} · ${t(entry.description)}`
          : entry.group,
      })),
    ],
    [data?.groups, t]
  )

  const estimatedRowHeight = isCompactViewport
    ? ROW_HEIGHT_COMPACT_PX
    : ROW_HEIGHT_DESKTOP_PX

  const rowVirtualizer = useVirtualizer({
    count: groupedRows.length,
    getScrollElement: () => scrollContainerRef.current,
    estimateSize: () => estimatedRowHeight,
    gap: ROW_GAP_PX,
    overscan: 1,
    initialRect: VERTICAL_FALLBACK_RECT,
    observeElementRect: observeVerticalListRect,
    measureElement: measureElementWithFallback,
    getItemKey: (index) => groupedRows[index]?.groupName ?? index,
  })

  useEffect(() => {
    rowVirtualizer.measure()
  }, [estimatedRowHeight, rowVirtualizer])

  useEffect(() => {
    groupScrollPositionsRef.current.clear()
    if (scrollContainerRef.current) {
      scrollContainerRef.current.scrollTop = 0
    }
  }, [windowHours, selectedGroup, deferredKeyword, includeFailed, page])

  const handlePreview = useCallback((selected: IQCheckResultItem) => {
    setPreviewItem(selected)
  }, [])

  const handleDelete = useCallback((selected: IQCheckResultItem) => {
    setDeletingItem(selected)
  }, [])

  const getInitialGroupScrollLeft = useCallback(
    (groupName: string) => groupScrollPositionsRef.current.get(groupName) ?? 0,
    []
  )

  const handleGroupScrollPositionChange = useCallback(
    (groupName: string, scrollLeft: number) => {
      groupScrollPositionsRef.current.set(groupName, scrollLeft)
    },
    []
  )

  const virtualRows = rowVirtualizer.getVirtualItems()
  const verticalPadding = getVirtualTrackPadding(
    virtualRows,
    rowVirtualizer.getTotalSize()
  )

  const hasFilters =
    selectedGroup !== 'all' ||
    keyword.trim().length > 0 ||
    windowHours !== IQ_CHECK_DEFAULT_WINDOW_HOURS

  const resetFilters = () => {
    setSelectedGroup('all')
    setKeyword('')
    setWindowHours(IQ_CHECK_DEFAULT_WINDOW_HOURS)
    setPage(1)
  }

  let body: ReactNode
  if (resultsQuery.isLoading) {
    body = <LoadingState message={t('Loading IQ check results...')} />
  } else if (resultsQuery.isError) {
    body = (
      <ErrorState
        description={t('Failed to load IQ check results')}
        onRetry={() => void resultsQuery.refetch()}
      />
    )
  } else if (items.length === 0) {
    let emptyDescription = t(
      'No generated HTML results have been recorded in this time window yet.'
    )
    let emptyAction: ReactNode = null
    if (hasFilters) {
      emptyDescription = t(
        'Try switching the time range or clearing your filters.'
      )
      emptyAction = (
        <Button
          type='button'
          size='sm'
          variant='outline'
          onClick={resetFilters}
        >
          {t('Clear filters')}
        </Button>
      )
    } else if (isAdmin) {
      emptyDescription = t(
        'Configure a drawing prompt and select groups to start generating HTML previews.'
      )
      emptyAction = (
        <Button type='button' size='sm' onClick={() => setConfigOpen(true)}>
          <Settings2 className='size-3.5' aria-hidden='true' />
          <span>{t('Configure IQ Check')}</span>
        </Button>
      )
    }

    body = (
      <EmptyState
        icon={BrainCircuit}
        title={
          hasFilters
            ? t('No matching IQ check results')
            : t('No IQ check results yet')
        }
        description={emptyDescription}
        action={emptyAction}
      />
    )
  } else {
    body = (
      <div className='flex flex-col gap-6'>
        <div
          data-slot='iq-check-group-list'
          className='flex flex-col gap-6'
          style={{
            paddingTop: verticalPadding.start,
            paddingBottom: verticalPadding.end,
          }}
        >
          {virtualRows.map((virtualRow) => {
            const groupRow = groupedRows[virtualRow.index]
            if (!groupRow) {
              return null
            }
            return (
              <div
                key={groupRow.groupName}
                ref={rowVirtualizer.measureElement}
                data-index={virtualRow.index}
              >
                <IQCheckGroupRow
                  groupName={groupRow.groupName}
                  groupDescription={groupRow.groupDescription}
                  items={groupRow.items}
                  isAdmin={isAdmin}
                  rowIndex={virtualRow.index}
                  getInitialScrollLeft={getInitialGroupScrollLeft}
                  onScrollPositionChange={handleGroupScrollPositionChange}
                  onPreview={handlePreview}
                  onDelete={isAdmin ? handleDelete : undefined}
                />
              </div>
            )
          })}
        </div>

        {totalPages > 1 ? (
          <div className='flex items-center justify-center gap-2 pt-2'>
            <Button
              type='button'
              size='sm'
              variant='outline'
              disabled={page <= 1}
              onClick={() => setPage((prev) => Math.max(1, prev - 1))}
            >
              {t('Previous')}
            </Button>
            <span className='text-muted-foreground text-xs tabular-nums'>
              {page} / {totalPages}
            </span>
            <Button
              type='button'
              size='sm'
              variant='outline'
              disabled={page >= totalPages}
              onClick={() => setPage((prev) => Math.min(totalPages, prev + 1))}
            >
              {t('Next')}
            </Button>
          </div>
        ) : null}
      </div>
    )
  }

  return (
    <div className='relative flex size-full min-h-0 flex-col overflow-hidden'>
      <header className='bg-background/95 supports-[backdrop-filter]:bg-background/80 flex flex-wrap items-center justify-between gap-3 border-b px-4 py-2.5 backdrop-blur'>
        <div className='flex flex-wrap items-center gap-2'>
          <BrainCircuit
            className='text-primary size-4 shrink-0'
            aria-hidden='true'
          />
          <h1 className='text-sm font-semibold'>{t('IQ Check')}</h1>
          <Badge variant='secondary' className='tabular-nums'>
            {total}
          </Badge>
          {summary ? (
            <Badge
              variant={summary.enabled ? 'secondary' : 'outline'}
              className='text-xs font-normal'
            >
              {summary.enabled
                ? t('Scheduled · {{interval}}', {
                    interval: formatIntervalSummary(
                      summary.interval_minutes,
                      t
                    ),
                  })
                : t('Schedule paused')}
            </Badge>
          ) : null}
        </div>

        <div className='flex flex-wrap items-center gap-2'>
          <Badge
            variant='outline'
            className='gap-1.5 border-amber-500/30 bg-amber-500/10 font-normal text-amber-700 dark:text-amber-300'
          >
            <Clock className='size-3.5 shrink-0' aria-hidden='true' />
            <span>
              {t('Kept for {{days}} days · Auto-delete', {
                days: retentionDays,
              })}
            </span>
          </Badge>

          {isAdmin ? (
            <>
              <Button
                type='button'
                size='sm'
                variant='outline'
                onClick={() => setConfigOpen(true)}
              >
                <Settings2 className='size-3.5' aria-hidden='true' />
                <span>{t('Settings')}</span>
              </Button>
              <Button
                type='button'
                size='sm'
                disabled={runMutation.isPending || isTaskActive}
                onClick={() => runMutation.mutate()}
              >
                {runMutation.isPending || isTaskActive ? (
                  <Loader2
                    className='size-3.5 animate-spin'
                    aria-hidden='true'
                  />
                ) : (
                  <Play className='size-3.5' aria-hidden='true' />
                )}
                <span>{isTaskActive ? t('Checking...') : t('Run Now')}</span>
              </Button>
            </>
          ) : null}
        </div>
      </header>

      {isTaskActive && activeTask ? (
        <div role='status' className='bg-primary/5 border-b px-4 py-2 text-xs'>
          <div className='text-primary flex flex-wrap items-center gap-2 font-medium'>
            <Loader2 className='size-3.5 animate-spin' aria-hidden='true' />
            <span>
              {activeTask.total > 0
                ? t('Running IQ check ({{processed}} / {{total}})...', {
                    processed: activeTask.processed,
                    total: activeTask.total,
                  })
                : t('IQ check task is queued and starting...')}
            </span>
          </div>
        </div>
      ) : null}

      {summary?.prompt ? (
        <div className='bg-muted/30 flex items-center justify-between gap-2 border-b px-4 py-2 text-xs'>
          <p className='text-muted-foreground line-clamp-1 min-w-0 flex-1'>
            <span className='text-foreground mr-1.5 font-medium'>
              {t('Current prompt')}:
            </span>
            <span>{summary.prompt}</span>
          </p>
          <CopyButton
            value={summary.prompt}
            size='icon'
            className='size-6'
            tooltip={t('Copy prompt')}
          />
        </div>
      ) : null}

      <div className='flex flex-wrap items-center justify-between gap-2 border-b px-4 py-2'>
        <div className='flex flex-wrap items-center gap-1.5'>
          <Button
            type='button'
            size='xs'
            variant={
              windowHours === IQ_CHECK_DEFAULT_WINDOW_HOURS
                ? 'secondary'
                : 'ghost'
            }
            aria-pressed={windowHours === IQ_CHECK_DEFAULT_WINDOW_HOURS}
            onClick={() => {
              setWindowHours(IQ_CHECK_DEFAULT_WINDOW_HOURS)
              setPage(1)
            }}
          >
            {t('Last 24 hours')}
          </Button>
          <Button
            type='button'
            size='xs'
            variant={
              windowHours === IQ_CHECK_MAX_WINDOW_HOURS ? 'secondary' : 'ghost'
            }
            aria-pressed={windowHours === IQ_CHECK_MAX_WINDOW_HOURS}
            onClick={() => {
              setWindowHours(IQ_CHECK_MAX_WINDOW_HOURS)
              setPage(1)
            }}
          >
            {t('Last 48 hours')}
          </Button>

          {groupOptions.length > 1 ? (
            <Select
              items={groupOptions}
              value={selectedGroup}
              onValueChange={(value) => {
                if (!value) return
                setSelectedGroup(value)
                setPage(1)
              }}
            >
              <SelectTrigger
                aria-label={t('Filter by group')}
                size='sm'
                className='h-7 max-w-56 min-w-36 text-xs'
              >
                <SelectValue />
              </SelectTrigger>
              <SelectContent alignItemWithTrigger={false}>
                <SelectGroup>
                  {groupOptions.map((option) => (
                    <SelectItem key={option.value} value={option.value}>
                      {option.label}
                    </SelectItem>
                  ))}
                </SelectGroup>
              </SelectContent>
            </Select>
          ) : null}

          {isAdmin ? (
            <Button
              type='button'
              size='xs'
              variant={includeFailed ? 'secondary' : 'ghost'}
              aria-pressed={includeFailed}
              onClick={() => {
                setIncludeFailed((prev) => !prev)
                setPage(1)
              }}
            >
              {t('Show failed')}
            </Button>
          ) : null}
        </div>

        <div className='flex flex-wrap items-center gap-2'>
          <Button
            type='button'
            size='icon-sm'
            variant='ghost'
            aria-label={t('Refresh records')}
            disabled={resultsQuery.isFetching}
            onClick={() =>
              void queryClient.invalidateQueries({
                queryKey: ['iq-check-results'],
              })
            }
          >
            <RefreshCw
              className={cn(
                'size-4',
                resultsQuery.isFetching && 'animate-spin'
              )}
              aria-hidden='true'
            />
          </Button>

          <div role='search' className='relative w-48 sm:w-60'>
            <Search
              className='text-muted-foreground pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2'
              aria-hidden='true'
            />
            <Input
              type='search'
              value={keyword}
              onChange={(event) => {
                setKeyword(event.target.value)
                setPage(1)
              }}
              placeholder={t('Search group or model...')}
              className='h-7 pl-8 text-xs'
            />
          </div>
        </div>
      </div>

      <div
        ref={scrollContainerRef}
        data-slot='iq-check-scroll-container'
        className='min-h-0 flex-1 overflow-y-auto p-4'
      >
        {body}
      </div>

      <IQCheckPreviewDialog
        item={previewItem}
        isAdmin={isAdmin}
        onOpenChange={(open) => {
          if (!open) {
            setPreviewItem(null)
          }
        }}
        onDelete={isAdmin ? handleDelete : undefined}
      />

      {isAdmin ? (
        <IQCheckConfigDialog open={configOpen} onOpenChange={setConfigOpen} />
      ) : null}

      <ConfirmDialog
        open={deletingItem !== null}
        onOpenChange={(open) => {
          if (!open) {
            setDeletingItem(null)
          }
        }}
        destructive
        isLoading={deleteMutation.isPending}
        title={t('Delete IQ check result?')}
        desc={t('This generated HTML preview will be permanently deleted.')}
        confirmText={t('Delete')}
        handleConfirm={() => {
          if (deletingItem) {
            deleteMutation.mutate(deletingItem.id)
          }
        }}
      />
    </div>
  )
}
