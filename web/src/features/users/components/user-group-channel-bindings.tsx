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
import { Label } from '@/components/ui/label'

import type { GroupChannelBindingRow } from '../lib'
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

export function UserGroupChannelBindings(props: UserGroupChannelBindingsProps) {
  const { t } = useTranslation()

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
    props.onChange([...props.value, { group: initialGroup, channel_id: 0 }])
  }

  const handleGroupChange = (index: number, nextGroup: string | null) => {
    const normalized = (nextGroup ?? '').trim()
    const next = props.value.map((row, idx) => {
      if (idx !== index) return row
      const existingChannel = channelById.get(row.channel_id)
      const keepsChannel =
        existingChannel !== undefined &&
        normalized !== '' &&
        existingChannel.groups.includes(normalized)
      return {
        group: normalized,
        channel_id: keepsChannel ? row.channel_id : 0,
      }
    })
    props.onChange(next)
  }

  const handleChannelChange = (index: number, nextChannelId: string | null) => {
    const parsed = nextChannelId ? Number.parseInt(nextChannelId, 10) : 0
    const channelId = Number.isFinite(parsed) && parsed > 0 ? parsed : 0
    const next = props.value.map((row, idx) =>
      idx === index ? { ...row, channel_id: channelId } : row
    )
    props.onChange(next)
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
              'Force requests from this user in the selected group to route exclusively to the pinned channel when that channel supports the requested model (no failover to other channels). Unsupported models fall back to normal group routing.'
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
          {props.value.map((row, index) => {
            const otherUsed = new Set(
              props.value
                .filter((_, idx) => idx !== index)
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
              ? channels.filter((ch) =>
                  Array.isArray(ch.groups) && ch.groups.includes(row.group)
                )
              : []

            const channelOptions = matchingChannels.map((ch) => ({
              value: String(ch.id),
              label: formatChannelLabel(ch, disabledLabel),
            }))

            const selectedChannel = channelById.get(row.channel_id)
            if (
              row.channel_id > 0 &&
              !matchingChannels.some((ch) => ch.id === row.channel_id)
            ) {
              const fallbackLabel = selectedChannel
                ? formatChannelLabel(selectedChannel, disabledLabel)
                : `#${row.channel_id}`
              channelOptions.unshift({
                value: String(row.channel_id),
                label: fallbackLabel,
              })
            }

            const isSelectedChannelDisabled =
              selectedChannel !== undefined &&
              selectedChannel.status !== CHANNEL_STATUS_ENABLED

            const rowKey = row.group
              ? `group:${row.group}`
              : `unset:${row.channel_id}:${
                  props.value
                    .slice(0, index)
                    .filter((prev) => !prev.group && prev.channel_id === row.channel_id)
                    .length
                }`

            return (
              <div
                key={rowKey}
                className='bg-muted/30 flex flex-col gap-2 rounded-md border p-2.5'
              >
                <div className='grid grid-cols-1 gap-2 sm:grid-cols-[minmax(0,1fr)_minmax(0,1.4fr)_auto] sm:items-end'>
                  <div className='space-y-1'>
                    <Label className='text-muted-foreground text-xs'>
                      {t('Group')}
                    </Label>
                    <Combobox
                      options={availableGroups.map((g) => ({
                        value: g,
                        label: g,
                      }))}
                      value={row.group || null}
                      onValueChange={(val) => handleGroupChange(index, val)}
                      placeholder={t('Select a group')}
                      aria-label={t('Pinned group')}
                      className='w-full'
                    />
                  </div>

                  <div className='space-y-1'>
                    <Label className='text-muted-foreground text-xs'>
                      {t('Pinned Channel')}
                    </Label>
                    <Combobox
                      options={channelOptions}
                      value={row.channel_id > 0 ? String(row.channel_id) : null}
                      onValueChange={(val) => handleChannelChange(index, val)}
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

                  <Button
                    type='button'
                    variant='ghost'
                    size='icon'
                    onClick={() => handleRemoveRule(index)}
                    aria-label={t('Remove channel rule')}
                    className='text-muted-foreground hover:text-destructive self-end'
                  >
                    <Trash2 className='h-4 w-4' aria-hidden='true' />
                  </Button>
                </div>

                {isSelectedChannelDisabled && (
                  <div className='flex items-center gap-1.5'>
                    <StatusBadge
                      label={t('Channel disabled — requests for its models will fail')}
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
      )}

      {props.errorMessage && (
        <p className='text-destructive text-xs font-medium'>
          {props.errorMessage}
        </p>
      )}
    </div>
  )
}
