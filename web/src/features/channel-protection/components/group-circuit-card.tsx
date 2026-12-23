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
  ChevronDown,
  ChevronRight,
  ExternalLink,
  RotateCcw,
} from 'lucide-react'
import { useTranslation } from 'react-i18next'

import { GroupBadge } from '@/components/group-badge'
import { StatusBadge, type StatusVariant } from '@/components/status-badge'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from '@/components/ui/collapsible'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'
import { ChannelTypeLogo } from '@/features/channels/components/channel-type-badge'
import { getChannelTypeLabel } from '@/features/channels/lib/channel-utils'
import { toIntlLocale } from '@/i18n/languages'
import { formatNumber } from '@/lib/format'
import { cn } from '@/lib/utils'

import {
  formatRemainingDuration,
  formatScopePhaseDetail,
  formatScopeTarget,
  getHealthStatusMeta,
  getScopePhaseVariant,
} from '../lib/format'
import type {
  ChannelCircuitChannelStatus,
  ChannelCircuitGroupSummary,
} from '../types'

interface GroupCircuitCardProps {
  group: ChannelCircuitGroupSummary
  globalEnabled: boolean
  expanded: boolean
  onExpandedChange: (expanded: boolean) => void
  canOperate: boolean
  onRequestReset: (channel: ChannelCircuitChannelStatus) => void
  resettingChannelId: number | null
}

function getChannelStatusLabel(
  status: number,
  t: (key: string) => string
): string {
  if (status === 2) return t('Manual Disabled')
  if (status === 3) return t('Auto Disabled')
  return t('Disabled')
}

function getProtectionBadgeMeta(
  globalEnabled: boolean,
  autoBan: boolean,
  t: (key: string) => string
): { label: string; variant: StatusVariant } {
  if (!globalEnabled) {
    return { label: t('Global Off'), variant: 'neutral' }
  }
  if (autoBan) {
    return { label: t('Enabled'), variant: 'success' }
  }
  return { label: t('Off'), variant: 'neutral' }
}

export function GroupCircuitCard(props: GroupCircuitCardProps) {
  const { t, i18n } = useTranslation()
  const locale = toIntlLocale(i18n.resolvedLanguage || i18n.language)
  const group = props.group
  const coolingDownCount = group.open_count + group.partial_count
  let borderClass: string | undefined
  if (coolingDownCount > 0) {
    borderClass = 'border-destructive/35'
  } else if (group.probe_ready_count > 0) {
    borderClass = 'border-warning/40'
  }

  return (
    <Card className={cn('gap-0 overflow-hidden py-0', borderClass)}>
      <Collapsible open={props.expanded} onOpenChange={props.onExpandedChange}>
        <div className='bg-muted/30 flex items-center justify-between gap-3 border-b px-4 py-3'>
          <h2 className='flex min-w-0 flex-1 items-center'>
            <CollapsibleTrigger
              render={
                <button
                  type='button'
                  className='focus-visible:ring-ring flex min-w-0 flex-1 items-center gap-2.5 rounded-md text-left outline-none focus-visible:ring-2'
                />
              }
            >
              {props.expanded ? (
                <ChevronDown
                  className='text-muted-foreground size-4 shrink-0'
                  aria-hidden='true'
                />
              ) : (
                <ChevronRight
                  className='text-muted-foreground size-4 shrink-0'
                  aria-hidden='true'
                />
              )}
              <GroupBadge
                group={group.group}
                ratio={group.group_ratio}
                copyable={false}
              />
              <span className='text-muted-foreground shrink-0 text-xs tabular-nums'>
                {t('{{shown}} / {{total}} channels', {
                  shown: formatNumber(group.channels.length, locale),
                  total: formatNumber(group.total_count, locale),
                })}
              </span>
            </CollapsibleTrigger>
          </h2>

          <div className='flex flex-wrap items-center justify-end gap-1.5'>
            {group.open_count > 0 && (
              <Badge variant='destructive' className='tabular-nums'>
                {t('Cooling Down')}: {formatNumber(group.open_count, locale)}
              </Badge>
            )}
            {group.partial_count > 0 && (
              <Badge
                variant='outline'
                className='border-warning/40 bg-warning/10 text-warning tabular-nums'
              >
                {t('Partial')}: {formatNumber(group.partial_count, locale)}
              </Badge>
            )}
            {group.probe_ready_count > 0 && (
              <Badge
                variant='outline'
                className='border-warning/40 bg-warning/10 text-warning tabular-nums'
              >
                {t('Probe Ready')}:{' '}
                {formatNumber(group.probe_ready_count, locale)}
              </Badge>
            )}
            {group.recovering_count > 0 && (
              <Badge
                variant='outline'
                className='border-info/40 bg-info/10 text-info tabular-nums'
              >
                {t('Recovering')}:{' '}
                {formatNumber(group.recovering_count, locale)}
              </Badge>
            )}
            {group.healthy_count > 0 && (
              <Badge
                variant='outline'
                className='border-success/40 bg-success/10 text-success tabular-nums'
              >
                {t('Healthy')}: {formatNumber(group.healthy_count, locale)}
              </Badge>
            )}
            {group.unprotected_count > 0 && (
              <Badge variant='secondary' className='tabular-nums'>
                {t('Unprotected')}:{' '}
                {formatNumber(group.unprotected_count, locale)}
              </Badge>
            )}
            {group.disabled_count > 0 && (
              <Badge
                variant='outline'
                className='text-muted-foreground tabular-nums'
              >
                {t('Disabled')}: {formatNumber(group.disabled_count, locale)}
              </Badge>
            )}
          </div>
        </div>

        <CollapsibleContent>
          <div
            tabIndex={0}
            role='region'
            aria-label={t('Channels in group {{group}}', {
              group: group.group,
            })}
            className='overflow-x-auto'
          >
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead scope='col' className='min-w-[260px] pl-4'>
                    {t('Channel')}
                  </TableHead>
                  <TableHead scope='col' className='w-[115px]'>
                    {t('Protection')}
                  </TableHead>
                  <TableHead scope='col' className='w-[170px]'>
                    {t('Health Status')}
                  </TableHead>
                  <TableHead scope='col' className='min-w-[260px]'>
                    {t('Active Circuit Details')}
                  </TableHead>
                  <TableHead scope='col' className='w-[140px]'>
                    {t('Recent Window')}
                  </TableHead>
                  <TableHead scope='col' className='w-[120px] pr-4 text-right'>
                    {t('Actions')}
                  </TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {group.channels.map((channel) => {
                  const healthMeta = getHealthStatusMeta(
                    channel.health_state,
                    t
                  )
                  const protectionMeta = getProtectionBadgeMeta(
                    props.globalEnabled,
                    channel.auto_ban,
                    t
                  )
                  const typeLabel = t(getChannelTypeLabel(channel.type))
                  const channelTag = channel.tag?.trim()
                  const hasCircuitState =
                    channel.active_scopes.length > 0 ||
                    channel.max_streak > 0 ||
                    channel.window_failed > 0
                  const isResetting = props.resettingChannelId === channel.id

                  return (
                    <TableRow key={`${group.group}-${channel.id}`}>
                      <TableCell className='pl-4 align-top'>
                        <div className='flex items-start gap-2.5'>
                          <ChannelTypeLogo
                            type={channel.type}
                            size={18}
                            className='mt-0.5'
                          />
                          <div className='min-w-0'>
                            <div className='flex flex-wrap items-center gap-1.5'>
                              <span className='font-medium break-all'>
                                {channel.name || `#${channel.id}`}
                              </span>
                              <span className='text-muted-foreground text-xs tabular-nums'>
                                #{channel.id}
                              </span>
                              {channelTag && (
                                <StatusBadge
                                  label={channelTag}
                                  autoColor={channelTag}
                                  size='sm'
                                  copyable={false}
                                />
                              )}
                              <Badge
                                variant='outline'
                                className='h-5 px-1.5 text-xs tabular-nums'
                              >
                                P{channel.priority}
                              </Badge>
                              {channel.multi_key && (
                                <Badge
                                  variant='secondary'
                                  className='h-5 px-1.5 text-xs tabular-nums'
                                >
                                  {t('{{count}} keys', {
                                    count: channel.multi_key_size,
                                  })}
                                </Badge>
                              )}
                            </div>
                            <div className='text-muted-foreground mt-0.5 flex flex-wrap items-center gap-2 text-xs'>
                              <span>{typeLabel}</span>
                              <span className='tabular-nums'>
                                {t('{{count}} models', {
                                  count: channel.model_count,
                                })}
                              </span>
                              {channel.status !== 1 && (
                                <span className='text-destructive'>
                                  {getChannelStatusLabel(channel.status, t)}
                                </span>
                              )}
                            </div>
                          </div>
                        </div>
                      </TableCell>

                      <TableCell className='align-top'>
                        <StatusBadge
                          label={protectionMeta.label}
                          variant={protectionMeta.variant}
                          copyable={false}
                          showDot
                        />
                      </TableCell>

                      <TableCell className='align-top'>
                        <div className='flex flex-col gap-1'>
                          <StatusBadge
                            label={healthMeta.label}
                            variant={healthMeta.variant}
                            copyable={false}
                            showDot
                          />
                          {channel.next_retry_in_ms > 0 && (
                            <span className='text-muted-foreground text-xs tabular-nums'>
                              {t('Next probe in {{time}}', {
                                time: formatRemainingDuration(
                                  channel.next_retry_in_ms,
                                  t
                                ),
                              })}
                            </span>
                          )}
                        </div>
                      </TableCell>

                      <TableCell className='align-top'>
                        {channel.active_scopes.length === 0 ? (
                          <span className='text-muted-foreground text-xs'>
                            {channel.health_state === 'healthy'
                              ? t('All models and keys healthy')
                              : t('No active circuit records')}
                          </span>
                        ) : (
                          <ul className='flex flex-col gap-1.5'>
                            {channel.active_scopes.map((scope) => (
                              <li
                                key={`${scope.scope}-${scope.key_hash ?? ''}-${scope.model_hash ?? ''}`}
                                className='bg-muted/40 flex flex-wrap items-center justify-between gap-2 rounded-md border px-2 py-1 text-xs'
                              >
                                <span className='font-medium break-all'>
                                  {formatScopeTarget(scope, t)}
                                </span>
                                <StatusBadge
                                  label={formatScopePhaseDetail(scope, t)}
                                  variant={getScopePhaseVariant(scope.phase)}
                                  copyable={false}
                                  showDot
                                  className='text-xs tabular-nums'
                                />
                              </li>
                            ))}
                          </ul>
                        )}
                      </TableCell>

                      <TableCell className='align-top'>
                        <div className='flex flex-col gap-0.5 text-xs tabular-nums'>
                          <span>
                            {t('{{failed}} / {{total}} failed', {
                              failed: formatNumber(
                                channel.window_failed,
                                locale
                              ),
                              total: formatNumber(channel.window_total, locale),
                            })}
                          </span>
                          {channel.max_streak > 0 && (
                            <span className='text-warning'>
                              {t('Streak: {{count}}', {
                                count: channel.max_streak,
                              })}
                            </span>
                          )}
                        </div>
                      </TableCell>

                      <TableCell className='pr-4 text-right align-top'>
                        <div className='flex items-center justify-end gap-1'>
                          {props.canOperate && hasCircuitState && (
                            <Button
                              variant='outline'
                              size='sm'
                              disabled={isResetting}
                              aria-label={t('Reset circuit for {{name}}', {
                                name: channel.name || `#${channel.id}`,
                              })}
                              onClick={() => props.onRequestReset(channel)}
                            >
                              <RotateCcw
                                className={cn(
                                  'size-3.5',
                                  isResetting && 'animate-spin'
                                )}
                                aria-hidden='true'
                              />
                              <span>{t('Reset')}</span>
                            </Button>
                          )}
                          <Button
                            variant='ghost'
                            size='icon'
                            className='size-8'
                            aria-label={t('Open {{name}} in Channels', {
                              name: channel.name || `#${channel.id}`,
                            })}
                            render={
                              <Link
                                to='/channels'
                                search={{
                                  filter: channel.name || String(channel.id),
                                }}
                              />
                            }
                          >
                            <ExternalLink
                              className='size-3.5'
                              aria-hidden='true'
                            />
                          </Button>
                        </div>
                      </TableCell>
                    </TableRow>
                  )
                })}
              </TableBody>
            </Table>
          </div>
        </CollapsibleContent>
      </Collapsible>
    </Card>
  )
}
