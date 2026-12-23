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
import { Plus, Trash2 } from 'lucide-react'
import { useMemo } from 'react'
import { useTranslation } from 'react-i18next'

import { StatusBadge } from '@/components/status-badge'
import { Button } from '@/components/ui/button'
import { Combobox } from '@/components/ui/combobox'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { toIntlLocale } from '@/i18n/languages'
import { formatNumber } from '@/lib/format'

import type { GroupChannelBindingRow, GroupChannelItem } from '../lib'
import type { UserChannelOption } from '../types'

interface UserGroupChannelBindingsProps {
  value: GroupChannelBindingRow[]
  onChange: (next: GroupChannelBindingRow[]) => void
  groups: string[]
  defaultGroup?: string
  channels: UserChannelOption[]
  isLoadingChannels?: boolean
  errorMessage?: string
}

const CHANNEL_STATUS_ENABLED = 1

function formatChannelLabel(
  channel: UserChannelOption,
  disabledLabel: string
): string {
  const parts = [`#${channel.id} ${channel.name}`]
  if (channel.tag) {
    parts.push(`[${channel.tag}]`)
  }
  if (channel.status !== CHANNEL_STATUS_ENABLED) {
    parts.push(`(${disabledLabel})`)
  }
  return parts.join(' ')
}

function clampWeight(raw: string): number {
  const parsed = Number.parseInt(raw, 10)
  if (!Number.isFinite(parsed) || parsed < 1) return 1
  return Math.min(parsed, 10000)
}

export function UserGroupChannelBindings(props: UserGroupChannelBindingsProps) {
  const { t, i18n } = useTranslation()
  const locale = toIntlLocale(i18n.resolvedLanguage || i18n.language)

  const selectableGroups = useMemo(
    () => props.groups.filter((g) => g.trim() !== '' && g !== 'auto'),
    [props.groups]
  )

  const channels = useMemo(
    () => (Array.isArray(props.channels) ? props.channels : []),
    [props.channels]
  )

  const channelById = useMemo(() => {
    const map = new Map<number, UserChannelOption>()
    for (const ch of channels) {
      map.set(ch.id, ch)
    }
    return map
  }, [channels])

  const usedGroups = useMemo(
    () => new Set(props.value.map((row) => row.group).filter(Boolean)),
    [props.value]
  )

  const handleAddRule = () => {
    let initialGroup = ''
    const preferred = props.defaultGroup?.trim() ?? ''
    if (
      preferred &&
      preferred !== 'auto' &&
      !usedGroups.has(preferred) &&
      selectableGroups.includes(preferred)
    ) {
      initialGroup = preferred
    } else {
      initialGroup = selectableGroups.find((g) => !usedGroups.has(g)) ?? ''
    }
    props.onChange([
      ...props.value,
      { group: initialGroup, channels: [{ channel_id: 0, weight: 1 }] },
    ])
  }

  const handleGroupChange = (index: number, nextGroup: string | null) => {
    const normalized = (nextGroup ?? '').trim()
    const next = props.value.map((row, idx) => {
      if (idx !== index) return row
      const kept = row.channels.filter((item) => {
        const existingChannel = channelById.get(item.channel_id)
        return (
          existingChannel !== undefined &&
          normalized !== '' &&
          existingChannel.groups.includes(normalized)
        )
      })
      return {
        group: normalized,
        channels: kept.length > 0 ? kept : [{ channel_id: 0, weight: 1 }],
      }
    })
    props.onChange(next)
  }

  const updateRowChannels = (
    ruleIndex: number,
    updater: (items: GroupChannelItem[]) => GroupChannelItem[]
  ) => {
    props.onChange(
      props.value.map((row, idx) =>
        idx === ruleIndex ? { ...row, channels: updater(row.channels) } : row
      )
    )
  }

  const handleAddChannel = (ruleIndex: number) => {
    updateRowChannels(ruleIndex, (items) => [
      ...items,
      { channel_id: 0, weight: 1 },
    ])
  }

  const handleChannelChange = (
    ruleIndex: number,
    itemIndex: number,
    nextChannelId: string | null
  ) => {
    const parsed = nextChannelId ? Number.parseInt(nextChannelId, 10) : 0
    const channelId = Number.isFinite(parsed) && parsed > 0 ? parsed : 0
    updateRowChannels(ruleIndex, (items) =>
      items.map((item, idx) =>
        idx === itemIndex ? { ...item, channel_id: channelId } : item
      )
    )
  }

  const handleWeightChange = (
    ruleIndex: number,
    itemIndex: number,
    rawWeight: string
  ) => {
    const weight = clampWeight(rawWeight)
    updateRowChannels(ruleIndex, (items) =>
      items.map((item, idx) => (idx === itemIndex ? { ...item, weight } : item))
    )
  }

  const handleRemoveChannel = (ruleIndex: number, itemIndex: number) => {
    const row = props.value[ruleIndex]
    if (!row || row.channels.length <= 1) {
      props.onChange(props.value.filter((_, idx) => idx !== ruleIndex))
      return
    }
    updateRowChannels(ruleIndex, (items) =>
      items.filter((_, idx) => idx !== itemIndex)
    )
  }

  const handleRemoveRule = (index: number) => {
    props.onChange(props.value.filter((_, idx) => idx !== index))
  }

  const disabledLabel = t('Disabled')

  return (
    <div className='space-y-3'>
      <div className='flex items-center justify-between gap-2'>
        <div>
          <h3 className='text-sm font-medium'>{t('Group Channel Pinning')}</h3>
          <p className='text-muted-foreground mt-1 text-xs'>
            {t(
              'Route requests from this user in the selected group exclusively to the configured channels. A single channel stays strictly locked; multiple channels share concurrency by weight and fail over within the bound pool under dynamic protection.'
            )}
          </p>
        </div>
        <Button
          type='button'
          variant='outline'
          size='sm'
          onClick={handleAddRule}
          disabled={
            selectableGroups.length > 0 &&
            usedGroups.size >= selectableGroups.length
          }
          className='shrink-0'
        >
          <Plus className='mr-1 h-4 w-4' aria-hidden='true' />
          {t('Add Rule')}
        </Button>
      </div>

      {props.value.length === 0 ? (
        <p className='text-muted-foreground rounded-md border border-dashed px-3 py-3 text-xs'>
          {t(
            'No channel pinning rules configured. This user follows normal group routing.'
          )}
        </p>
      ) : (
        <div className='space-y-2.5'>
          {props.value.map((row, ruleIndex) => {
            const otherUsed = new Set(
              props.value
                .filter((_, idx) => idx !== ruleIndex)
                .map((item) => item.group)
                .filter(Boolean)
            )
            const availableGroups = selectableGroups.filter(
              (g) => g === row.group || !otherUsed.has(g)
            )
            if (row.group && !availableGroups.includes(row.group)) {
              availableGroups.unshift(row.group)
            }

            const matchingChannels = row.group
              ? channels.filter(
                  (ch) =>
                    Array.isArray(ch.groups) && ch.groups.includes(row.group)
                )
              : []

            const totalWeight = row.channels.reduce(
              (sum, item) => sum + (item.weight > 0 ? item.weight : 1),
              0
            )
            const selectedChannelIds = new Set(
              row.channels.map((item) => item.channel_id).filter((id) => id > 0)
            )
            const hasAvailableChannelToAdd =
              Boolean(row.group) &&
              matchingChannels.some((ch) => !selectedChannelIds.has(ch.id))

            const rowKey = row.group
              ? `group:${row.group}`
              : `unset:${ruleIndex}`

            return (
              <div
                key={rowKey}
                className='bg-muted/30 flex flex-col gap-2.5 rounded-md border p-3'
              >
                <div className='flex items-end gap-2'>
                  <div className='min-w-0 flex-1 space-y-1'>
                    <Label className='text-muted-foreground text-xs'>
                      {t('Group')}
                    </Label>
                    <Combobox
                      options={availableGroups.map((g) => ({
                        value: g,
                        label: g,
                      }))}
                      value={row.group || null}
                      onValueChange={(val) => handleGroupChange(ruleIndex, val)}
                      placeholder={t('Select a group')}
                      aria-label={t('Pinned group')}
                      className='w-full'
                    />
                  </div>
                  <Button
                    type='button'
                    variant='outline'
                    size='sm'
                    onClick={() => handleAddChannel(ruleIndex)}
                    disabled={!hasAvailableChannelToAdd}
                    className='shrink-0'
                  >
                    <Plus className='mr-1 h-3.5 w-3.5' aria-hidden='true' />
                    {t('Add Channel')}
                  </Button>
                  <Button
                    type='button'
                    variant='ghost'
                    size='icon'
                    onClick={() => handleRemoveRule(ruleIndex)}
                    aria-label={t('Remove channel rule')}
                    className='text-muted-foreground hover:text-destructive shrink-0'
                  >
                    <Trash2 className='h-4 w-4' aria-hidden='true' />
                  </Button>
                </div>

                <div className='space-y-2'>
                  {row.channels.map((item, itemIndex) => {
                    const otherChannelIds = new Set(
                      row.channels
                        .filter((_, idx) => idx !== itemIndex)
                        .map((entry) => entry.channel_id)
                        .filter((id) => id > 0)
                    )
                    const channelOptions = matchingChannels
                      .filter(
                        (ch) =>
                          ch.id === item.channel_id ||
                          !otherChannelIds.has(ch.id)
                      )
                      .map((ch) => ({
                        value: String(ch.id),
                        label: formatChannelLabel(ch, disabledLabel),
                      }))

                    const selectedChannel = channelById.get(item.channel_id)
                    if (
                      item.channel_id > 0 &&
                      !channelOptions.some(
                        (opt) => opt.value === String(item.channel_id)
                      )
                    ) {
                      const fallbackLabel = selectedChannel
                        ? formatChannelLabel(selectedChannel, disabledLabel)
                        : `#${item.channel_id}`
                      channelOptions.unshift({
                        value: String(item.channel_id),
                        label: fallbackLabel,
                      })
                    }

                    const isSelectedChannelDisabled =
                      selectedChannel !== undefined &&
                      selectedChannel.status !== CHANNEL_STATUS_ENABLED
                    const sharePercent =
                      totalWeight > 0
                        ? Math.round((item.weight / totalWeight) * 100)
                        : 0

                    const itemKey =
                      item.channel_id > 0
                        ? `ch:${item.channel_id}`
                        : `unset:${
                            row.channels
                              .slice(0, itemIndex)
                              .filter((prev) => prev.channel_id <= 0).length
                          }`

                    return (
                      <div key={itemKey} className='flex flex-col gap-1'>
                        <div className='grid grid-cols-1 gap-2 sm:grid-cols-[minmax(0,1fr)_110px_auto] sm:items-end'>
                          <div className='space-y-1'>
                            <Label className='text-muted-foreground text-xs'>
                              {t('Pinned Channel')}
                            </Label>
                            <Combobox
                              options={channelOptions}
                              value={
                                item.channel_id > 0
                                  ? String(item.channel_id)
                                  : null
                              }
                              onValueChange={(val) =>
                                handleChannelChange(ruleIndex, itemIndex, val)
                              }
                              placeholder={
                                row.group
                                  ? t('Select a channel')
                                  : t('Select a group first')
                              }
                              emptyText={
                                props.isLoadingChannels
                                  ? t('Loading...')
                                  : t('No channels in this group')
                              }
                              disabled={!row.group}
                              aria-label={t('Pinned channel')}
                              className='w-full'
                            />
                          </div>

                          <div className='space-y-1'>
                            <Label className='text-muted-foreground text-xs'>
                              {row.channels.length > 1
                                ? `${t('Weight')} (${formatNumber(sharePercent, locale)}%)`
                                : t('Weight')}
                            </Label>
                            <Input
                              type='number'
                              min={1}
                              max={10000}
                              value={item.weight}
                              aria-label={t('Channel weight')}
                              onChange={(e) =>
                                handleWeightChange(
                                  ruleIndex,
                                  itemIndex,
                                  e.target.value
                                )
                              }
                              className='tabular-nums'
                            />
                          </div>

                          <Button
                            type='button'
                            variant='ghost'
                            size='icon'
                            onClick={() =>
                              handleRemoveChannel(ruleIndex, itemIndex)
                            }
                            aria-label={t('Remove channel')}
                            className='text-muted-foreground hover:text-destructive self-end'
                          >
                            <Trash2 className='h-4 w-4' aria-hidden='true' />
                          </Button>
                        </div>

                        {isSelectedChannelDisabled && (
                          <div className='flex items-center gap-1.5'>
                            <StatusBadge
                              label={t(
                                'Channel disabled — requests for its models will fail'
                              )}
                              variant='warning'
                              size='sm'
                              copyable={false}
                              className='font-normal'
                            />
                          </div>
                        )}
                      </div>
                    )
                  })}
                </div>
              </div>
            )
          })}
        </div>
      )}

      {props.errorMessage && (
        <p className='text-destructive text-xs font-medium'>
          {props.errorMessage}
        </p>
      )}
    </div>
  )
}
