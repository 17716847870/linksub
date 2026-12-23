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
import { Link } from '@tanstack/react-router'
import {
  Activity,
  AlertTriangle,
  CheckCircle2,
  Database,
  Radio,
  RefreshCw,
  Search,
  Settings2,
  ShieldAlert,
  ShieldCheck,
} from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { ConfirmDialog } from '@/components/confirm-dialog'
import { EmptyState } from '@/components/empty-state'
import { ErrorState } from '@/components/error-state'
import { SectionPageLayout } from '@/components/layout'
import { LoadingState } from '@/components/loading-state'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Badge, badgeVariants } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select'
import { Switch } from '@/components/ui/switch'
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from '@/components/ui/tooltip'
import { toIntlLocale } from '@/i18n/languages'
import {
  ADMIN_PERMISSION_ACTIONS,
  ADMIN_PERMISSION_RESOURCES,
  hasPermission,
} from '@/lib/admin-permissions'
import { formatNumber } from '@/lib/format'
import { handleServerError } from '@/lib/handle-server-error'
import { ROLE } from '@/lib/roles'
import { requireServerSuccess } from '@/lib/server-error-message'
import { cn } from '@/lib/utils'
import { useAuthStore } from '@/stores/auth-store'

import { getChannelCircuitStatus, resetChannelCircuit } from './api'
import { GroupCircuitCard } from './components/group-circuit-card'
import { filterCircuitGroups } from './lib/format'
import type { ChannelCircuitChannelStatus, HealthFilterValue } from './types'

interface ChannelProtectionPageProps {
  initialGroup?: string
}

export function ChannelProtectionPage(props: ChannelProtectionPageProps) {
  const { t, i18n } = useTranslation()
  const locale = toIntlLocale(i18n.resolvedLanguage || i18n.language)
  const queryClient = useQueryClient()
  const currentUser = useAuthStore((state) => state.auth.user)
  const isRoot = currentUser?.role === ROLE.SUPER_ADMIN
  const canOperate = hasPermission(
    currentUser,
    ADMIN_PERMISSION_RESOURCES.CHANNEL,
    ADMIN_PERMISSION_ACTIONS.OPERATE
  )

  const [autoRefresh, setAutoRefresh] = useState(true)
  const [searchQuery, setSearchQuery] = useState('')
  const [selectedGroup, setSelectedGroup] = useState(
    props.initialGroup || 'all'
  )
  const [healthFilter, setHealthFilter] = useState<HealthFilterValue>('all')
  const [protectedOnly, setProtectedOnly] = useState(false)
  const [collapsedGroups, setCollapsedGroups] = useState<
    Record<string, boolean>
  >({})
  const [resetTarget, setResetTarget] =
    useState<ChannelCircuitChannelStatus | null>(null)

  useEffect(() => {
    if (props.initialGroup) {
      setSelectedGroup(props.initialGroup)
    }
  }, [props.initialGroup])

  const statusQuery = useQuery({
    queryKey: ['channel-circuit-status'],
    queryFn: async () => {
      const response = requireServerSuccess(await getChannelCircuitStatus())
      if (!response.data) {
        throw new Error(t('Failed to load dynamic protection status'))
      }
      return response.data
    },
    refetchInterval: autoRefresh ? 15_000 : false,
  })

  const resetMutation = useMutation({
    mutationFn: async (channelId: number) =>
      requireServerSuccess(await resetChannelCircuit(channelId)),
    onSuccess: async () => {
      toast.success(t('Dynamic channel protection state has been reset'))
      setResetTarget(null)
      await queryClient.invalidateQueries({
        queryKey: ['channel-circuit-status'],
      })
    },
    onError: (error) => {
      handleServerError(error, t('Failed to reset dynamic protection state'))
    },
  })

  const overview = statusQuery.data
  const effectiveSelectedGroup = useMemo(() => {
    if (selectedGroup === 'all') return 'all'
    if (!overview) return selectedGroup
    return overview.groups.some((group) => group.group === selectedGroup)
      ? selectedGroup
      : 'all'
  }, [overview, selectedGroup])

  const filteredGroups = useMemo(() => {
    if (!overview) return []
    return filterCircuitGroups(overview.groups, {
      query: searchQuery,
      group: effectiveSelectedGroup,
      health: healthFilter,
      protectedOnly,
    })
  }, [
    overview,
    searchQuery,
    effectiveSelectedGroup,
    healthFilter,
    protectedOnly,
  ])

  const allExpanded =
    filteredGroups.length > 0 &&
    filteredGroups.every((group) => !collapsedGroups[group.group])

  const handleToggleExpandAll = () => {
    if (allExpanded) {
      const next: Record<string, boolean> = {}
      for (const group of filteredGroups) {
        next[group.group] = true
      }
      setCollapsedGroups(next)
      return
    }
    setCollapsedGroups({})
  }

  const renderGlobalBadge = () => {
    if (!overview) return null
    const label = overview.global_enabled
      ? t('Global Enabled')
      : t('Global Off')
    const variant = overview.global_enabled ? 'outline' : 'secondary'
    if (!isRoot) {
      return <Badge variant={variant}>{label}</Badge>
    }
    return (
      <Tooltip>
        <TooltipTrigger
          render={
            <Link
              to='/system-settings/request-policies/$section'
              params={{ section: 'health' }}
              aria-label={t('Configure Dynamic Protection')}
              className={cn(
                badgeVariants({ variant }),
                'shrink-0 cursor-pointer',
                overview.global_enabled &&
                  'border-success/40 bg-success/10 text-success'
              )}
            />
          }
        >
          <span>{label}</span>
          <Settings2 className='size-3' aria-hidden='true' />
        </TooltipTrigger>
        <TooltipContent>
          <p>{t('Configure Dynamic Protection')}</p>
        </TooltipContent>
      </Tooltip>
    )
  }

  const renderContent = () => {
    if (statusQuery.isLoading) {
      return (
        <LoadingState message={t('Loading dynamic protection status...')} />
      )
    }
    if (statusQuery.isError || !overview) {
      return (
        <ErrorState
          title={t('Failed to load dynamic protection status')}
          description={
            statusQuery.error instanceof Error
              ? statusQuery.error.message
              : undefined
          }
          onRetry={() => void statusQuery.refetch()}
        />
      )
    }

    return (
      <div className='flex flex-col gap-4'>
        {!overview.global_enabled && (
          <Alert>
            <AlertTriangle className='size-4' aria-hidden='true' />
            <AlertTitle>
              {t('Global dynamic channel protection is currently disabled')}
            </AlertTitle>
            <AlertDescription>
              {t(
                'Enable the global switch in System Settings -> Request Policies -> Channel Health for per-channel protection to take effect.'
              )}
            </AlertDescription>
          </Alert>
        )}

        <div className='grid grid-cols-2 gap-3 lg:grid-cols-4'>
          <Card className='py-0'>
            <CardContent className='flex items-center justify-between p-4'>
              <div>
                <p className='text-muted-foreground text-xs'>
                  {t('Protected Channels')}
                </p>
                <p className='mt-1 text-2xl font-semibold tabular-nums'>
                  {formatNumber(overview.protected_channels, locale)}
                  <span className='text-muted-foreground text-sm font-normal'>
                    {' '}
                    / {formatNumber(overview.total_channels, locale)}
                  </span>
                </p>
              </div>
              <ShieldCheck
                className='text-muted-foreground size-5 shrink-0'
                aria-hidden='true'
              />
            </CardContent>
          </Card>

          <Card className='py-0'>
            <CardContent className='flex items-center justify-between p-4'>
              <div>
                <p className='text-muted-foreground text-xs'>{t('Healthy')}</p>
                <p className='text-success mt-1 text-2xl font-semibold tabular-nums'>
                  {formatNumber(overview.healthy_channels, locale)}
                </p>
              </div>
              <CheckCircle2
                className='text-success size-5 shrink-0'
                aria-hidden='true'
              />
            </CardContent>
          </Card>

          <Card className='py-0'>
            <CardContent className='flex items-center justify-between p-4'>
              <div>
                <p className='text-muted-foreground text-xs'>
                  {t('Cooling Down / Impacted')}
                </p>
                <p
                  className={cn(
                    'mt-1 text-2xl font-semibold tabular-nums',
                    overview.impacted_channels > 0
                      ? 'text-destructive'
                      : 'text-foreground'
                  )}
                >
                  {formatNumber(overview.impacted_channels, locale)}
                </p>
              </div>
              <ShieldAlert
                className={cn(
                  'size-5 shrink-0',
                  overview.impacted_channels > 0
                    ? 'text-destructive'
                    : 'text-muted-foreground'
                )}
                aria-hidden='true'
              />
            </CardContent>
          </Card>

          <Card className='py-0'>
            <CardContent className='flex items-center justify-between p-4'>
              <div>
                <p className='text-muted-foreground text-xs'>
                  {t('Recovering')}
                </p>
                <p className='text-info mt-1 text-2xl font-semibold tabular-nums'>
                  {formatNumber(overview.recovering_channels, locale)}
                </p>
              </div>
              <Activity
                className='text-info size-5 shrink-0'
                aria-hidden='true'
              />
            </CardContent>
          </Card>
        </div>

        <div className='text-muted-foreground flex flex-wrap items-center justify-between gap-2 text-xs tabular-nums'>
          <span>
            {t(
              'Policy: window {{window}}s · threshold {{threshold}} · failure rate {{rate}}% (min {{samples}}) · cooldown {{base}}s – {{max}}s',
              {
                window: formatNumber(overview.failure_window_seconds, locale),
                threshold: formatNumber(overview.failure_threshold, locale),
                rate: formatNumber(overview.failure_rate_percent, locale),
                samples: formatNumber(overview.failure_min_samples, locale),
                base: formatNumber(overview.base_cooldown_seconds, locale),
                max: formatNumber(overview.max_cooldown_seconds, locale),
              }
            )}
          </span>
          <span>
            {t('{{count}} groups', {
              count: overview.total_groups,
            })}
          </span>
        </div>

        <div className='flex flex-wrap items-center gap-2'>
          <div className='relative min-w-[220px] flex-1 sm:max-w-xs'>
            <Label htmlFor='circuit-search' className='sr-only'>
              {t('Search group, channel, or model...')}
            </Label>
            <Search
              className='text-muted-foreground pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2'
              aria-hidden='true'
            />
            <Input
              id='circuit-search'
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder={t('Search group, channel, or model...')}
              className='h-8 pl-8'
            />
          </div>

          <Label htmlFor='circuit-group-filter' className='sr-only'>
            {t('Filter by group')}
          </Label>
          <NativeSelect
            id='circuit-group-filter'
            aria-label={t('Filter by group')}
            value={effectiveSelectedGroup}
            onChange={(e) => setSelectedGroup(e.target.value)}
            className='w-auto min-w-[150px]'
          >
            <NativeSelectOption value='all'>
              {t('All Groups')}
            </NativeSelectOption>
            {overview.groups.map((group) => (
              <NativeSelectOption key={group.group} value={group.group}>
                {group.group} ({group.total_count})
              </NativeSelectOption>
            ))}
          </NativeSelect>

          <Label htmlFor='circuit-health-filter' className='sr-only'>
            {t('Filter by health status')}
          </Label>
          <NativeSelect
            id='circuit-health-filter'
            aria-label={t('Filter by health status')}
            value={healthFilter}
            onChange={(e) =>
              setHealthFilter(e.target.value as HealthFilterValue)
            }
            className='w-auto min-w-[150px]'
          >
            <NativeSelectOption value='all'>
              {t('All States')}
            </NativeSelectOption>
            <NativeSelectOption value='impacted_or_recovering'>
              {t('Impacted & Recovering')}
            </NativeSelectOption>
            <NativeSelectOption value='open'>
              {t('Cooling Down')}
            </NativeSelectOption>
            <NativeSelectOption value='healthy'>
              {t('Healthy')}
            </NativeSelectOption>
            <NativeSelectOption value='unprotected'>
              {t('Unprotected')}
            </NativeSelectOption>
            <NativeSelectOption value='disabled'>
              {t('Disabled')}
            </NativeSelectOption>
          </NativeSelect>

          <div className='flex items-center gap-2 px-1'>
            <Switch
              id='circuit-protected-only'
              checked={protectedOnly}
              onCheckedChange={setProtectedOnly}
            />
            <Label
              htmlFor='circuit-protected-only'
              className='cursor-pointer text-xs whitespace-nowrap'
            >
              {t('Protected only')}
            </Label>
          </div>

          {filteredGroups.length > 1 && (
            <Button
              variant='ghost'
              size='sm'
              className='ml-auto'
              onClick={handleToggleExpandAll}
            >
              {allExpanded ? t('Collapse All') : t('Expand All')}
            </Button>
          )}
        </div>

        {filteredGroups.length === 0 ? (
          <EmptyState
            bordered
            icon={ShieldCheck}
            title={t('No matching channels')}
            description={t(
              'Try adjusting your group, state, or search filters.'
            )}
          />
        ) : (
          <div className='flex flex-col gap-4'>
            {filteredGroups.map((group) => (
              <GroupCircuitCard
                key={group.group}
                group={group}
                globalEnabled={overview.global_enabled}
                expanded={!collapsedGroups[group.group]}
                onExpandedChange={(open) =>
                  setCollapsedGroups((prev) => ({
                    ...prev,
                    [group.group]: !open,
                  }))
                }
                canOperate={canOperate}
                onRequestReset={(channel) => setResetTarget(channel)}
                resettingChannelId={
                  resetMutation.isPending && resetTarget ? resetTarget.id : null
                }
              />
            ))}
          </div>
        )}
      </div>
    )
  }

  return (
    <>
      <SectionPageLayout>
        <SectionPageLayout.Title>
          <span className='flex min-w-0 flex-wrap items-center gap-2'>
            <span className='truncate'>{t('Dynamic Protection')}</span>
            {renderGlobalBadge()}
            {overview && (
              <Badge variant='outline' className='shrink-0 gap-1 text-xs'>
                <Database className='size-3' aria-hidden='true' />
                <span>
                  {overview.storage_backend === 'redis'
                    ? 'Redis'
                    : t('In-Memory')}
                </span>
              </Badge>
            )}
          </span>
        </SectionPageLayout.Title>

        <SectionPageLayout.Actions>
          <div className='flex flex-wrap items-center gap-2'>
            <div className='flex items-center gap-2'>
              <Switch
                id='circuit-auto-refresh'
                checked={autoRefresh}
                onCheckedChange={setAutoRefresh}
              />
              <Label
                htmlFor='circuit-auto-refresh'
                className='text-muted-foreground cursor-pointer text-xs whitespace-nowrap'
              >
                {t('Auto-refresh (15s)')}
              </Label>
            </div>
            <Button
              variant='outline'
              size='sm'
              disabled={statusQuery.isFetching}
              onClick={() => void statusQuery.refetch()}
            >
              <RefreshCw
                className={cn(
                  'size-3.5',
                  statusQuery.isFetching && 'animate-spin'
                )}
                aria-hidden='true'
              />
              <span>{t('Refresh')}</span>
            </Button>
            <Button
              variant='outline'
              size='sm'
              render={<Link to='/channels' />}
            >
              <Radio className='size-3.5' aria-hidden='true' />
              <span>{t('Channels')}</span>
            </Button>
          </div>
        </SectionPageLayout.Actions>

        <SectionPageLayout.Content>{renderContent()}</SectionPageLayout.Content>
      </SectionPageLayout>

      <ConfirmDialog
        open={resetTarget != null}
        onOpenChange={(open) => {
          if (!open) setResetTarget(null)
        }}
        title={t('Reset dynamic channel protection')}
        desc={
          resetTarget
            ? t(
                'Clear all active cooldowns and failure windows for channel "{{name}}" (#{{id}})? Traffic will immediately resume routing to this channel.',
                {
                  name: resetTarget.name || `#${resetTarget.id}`,
                  id: resetTarget.id,
                }
              )
            : ''
        }
        confirmText={t('Reset')}
        isLoading={resetMutation.isPending}
        handleConfirm={() => {
          if (resetTarget) {
            resetMutation.mutate(resetTarget.id)
          }
        }}
      />
    </>
  )
}
