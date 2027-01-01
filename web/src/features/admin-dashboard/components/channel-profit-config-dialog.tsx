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
import { Loader2, Search } from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { Dialog } from '@/components/dialog'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Input } from '@/components/ui/input'
import { CHANNEL_STATUS } from '@/features/channels/constants'
import {
  aggregateChannelsByTag,
  isMultiKeyChannel,
  isTagAggregateRow,
  type TagRow,
} from '@/features/channels/lib'
import type { Channel } from '@/features/channels/types'

const SUB2API_CHANNEL_TYPE = 59
const NEWAPI_CHANNEL_TYPE = 60

interface ChannelProfitConfigDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  channels: Channel[]
  selectedIds: number[]
  saving: boolean
  onSave: (channelIds: number[]) => Promise<void>
}

function isUpstreamCapableChannel(channel: Channel): boolean {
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

function matchesSearch(channel: Channel, keyword: string): boolean {
  if (!keyword) return true
  const haystacks = [
    channel.name,
    channel.tag ?? '',
    channel.group ?? '',
    String(channel.id),
  ]
  return haystacks.some((item) => item.toLowerCase().includes(keyword))
}

export function ChannelProfitConfigDialog(
  props: ChannelProfitConfigDialogProps
) {
  const { t } = useTranslation()
  const existingChannelIds = useMemo(
    () => new Set(props.channels.map((ch) => ch.id)),
    [props.channels]
  )

  const [keyword, setKeyword] = useState('')
  const [draftIds, setDraftIds] = useState<Set<number>>(
    () => new Set(props.selectedIds.filter((id) => existingChannelIds.has(id)))
  )

  useEffect(() => {
    if (props.open) {
      setDraftIds(
        new Set(props.selectedIds.filter((id) => existingChannelIds.has(id)))
      )
      setKeyword('')
    }
  }, [existingChannelIds, props.open, props.selectedIds])

  const groupedRows = useMemo(
    () => aggregateChannelsByTag(props.channels),
    [props.channels]
  )

  const filteredRows = useMemo(() => {
    const normalized = keyword.trim().toLowerCase()
    if (!normalized) return groupedRows

    const matched: (Channel | TagRow)[] = []
    for (const row of groupedRows) {
      if (isTagAggregateRow(row)) {
        const tagMatches = row.name.toLowerCase().includes(normalized)
        if (tagMatches) {
          matched.push(row)
          continue
        }
        const matchedChildren = row.children.filter((child) =>
          matchesSearch(child, normalized)
        )
        if (matchedChildren.length > 0) {
          matched.push({ ...row, children: matchedChildren })
        }
      } else if (matchesSearch(row, normalized)) {
        matched.push(row)
      }
    }
    return matched
  }, [groupedRows, keyword])

  const toggleChannel = (channelId: number, checked: boolean) => {
    setDraftIds((prev) => {
      const next = new Set(prev)
      if (checked) {
        next.add(channelId)
      } else {
        next.delete(channelId)
      }
      return next
    })
  }

  const toggleGroup = (children: Channel[], checked: boolean) => {
    setDraftIds((prev) => {
      const next = new Set(prev)
      for (const child of children) {
        if (checked) {
          next.add(child.id)
        } else {
          next.delete(child.id)
        }
      }
      return next
    })
  }

  const handleSelectAll = () => {
    setDraftIds(new Set(props.channels.map((ch) => ch.id)))
  }

  const handleSelectUpstreamCapable = () => {
    setDraftIds(
      new Set(
        props.channels
          .filter(isUpstreamCapableChannel)
          .map((channel) => channel.id)
      )
    )
  }

  const handleClear = () => {
    setDraftIds(new Set())
  }

  const handleSave = () => {
    const nextIds = [...draftIds].sort((a, b) => a - b)
    void props.onSave(nextIds)
  }

  const handleResetToAll = () => {
    void props.onSave([])
  }

  return (
    <Dialog
      open={props.open}
      onOpenChange={(open) => {
        if (!props.saving) {
          props.onOpenChange(open)
        }
      }}
      title={t('Configure Profit Channels')}
      description={t(
        'Select which channels are included in today and history profit statistics. Leave empty to include all channels.'
      )}
      maxWidth='lg'
      contentHeight='auto'
      bodyClassName='space-y-3'
      footer={
        <div className='flex w-full flex-wrap items-center justify-between gap-2'>
          <span className='text-muted-foreground text-xs tabular-nums'>
            {t('Selected {{count}} / {{total}}', {
              count: draftIds.size,
              total: props.channels.length,
            })}
          </span>
          <div className='flex items-center gap-2'>
            <Button
              type='button'
              variant='ghost'
              size='sm'
              onClick={handleResetToAll}
              disabled={props.saving}
            >
              {t('Reset to All')}
            </Button>
            <Button
              type='button'
              variant='outline'
              size='sm'
              onClick={() => props.onOpenChange(false)}
              disabled={props.saving}
            >
              {t('Cancel')}
            </Button>
            <Button
              type='button'
              size='sm'
              onClick={handleSave}
              disabled={props.saving}
            >
              {props.saving && (
                <Loader2 data-icon='inline-start' className='animate-spin' />
              )}
              {t('Save')}
            </Button>
          </div>
        </div>
      }
    >
      <div className='space-y-3 py-1'>
        <div className='relative'>
          <Search
            className='text-muted-foreground pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2'
            aria-hidden='true'
          />
          <Input
            value={keyword}
            onChange={(e) => setKeyword(e.target.value)}
            placeholder={t('Search channels by name, tag, group, or ID...')}
            className='pl-8'
          />
        </div>

        <div className='flex flex-wrap items-center gap-2'>
          <Button
            type='button'
            variant='outline'
            size='xs'
            onClick={handleSelectUpstreamCapable}
          >
            {t('Select Upstream-Capable')}
          </Button>
          <Button
            type='button'
            variant='outline'
            size='xs'
            onClick={handleSelectAll}
          >
            {t('Select All')}
          </Button>
          <Button
            type='button'
            variant='outline'
            size='xs'
            onClick={handleClear}
          >
            {t('Clear')}
          </Button>
        </div>

        <div className='max-h-80 divide-y overflow-y-auto rounded-lg border'>
          {filteredRows.length === 0 ? (
            <div className='text-muted-foreground flex h-24 items-center justify-center text-xs'>
              {t('No channels match this filter')}
            </div>
          ) : (
            filteredRows.map((row) => {
              if (isTagAggregateRow(row)) {
                const selectedInGroup = row.children.filter((child) =>
                  draftIds.has(child.id)
                ).length
                const allChecked =
                  row.children.length > 0 &&
                  selectedInGroup === row.children.length
                const isIndeterminate =
                  selectedInGroup > 0 && selectedInGroup < row.children.length

                return (
                  <div key={`tag:${row.tag}`} className='divide-y'>
                    <label className='bg-muted/30 flex cursor-pointer items-center justify-between gap-2 px-3 py-2 text-xs font-medium'>
                      <span className='flex min-w-0 items-center gap-2'>
                        <Checkbox
                          checked={allChecked}
                          indeterminate={isIndeterminate}
                          onCheckedChange={(checked) =>
                            toggleGroup(row.children, Boolean(checked))
                          }
                        />
                        <span className='truncate'>{row.name}</span>
                        <Badge variant='secondary' className='text-[10px]'>
                          {t('{{count}} groups', {
                            count: row.children.length,
                          })}
                        </Badge>
                      </span>
                      <span className='text-muted-foreground font-mono text-[11px] tabular-nums'>
                        {selectedInGroup}/{row.children.length}
                      </span>
                    </label>
                    <div className='divide-y'>
                      {row.children.map((child) => (
                        <label
                          key={child.id}
                          className='hover:bg-muted/20 flex cursor-pointer items-center justify-between gap-2 py-1.5 pr-3 pl-8 text-xs'
                        >
                          <span className='flex min-w-0 items-center gap-2'>
                            <Checkbox
                              checked={draftIds.has(child.id)}
                              onCheckedChange={(checked) =>
                                toggleChannel(child.id, Boolean(checked))
                              }
                            />
                            <span className='truncate font-medium'>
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
                          </span>
                          <span className='text-muted-foreground max-w-44 truncate text-[11px]'>
                            {child.group}
                          </span>
                        </label>
                      ))}
                    </div>
                  </div>
                )
              }

              return (
                <label
                  key={row.id}
                  className='hover:bg-muted/20 flex cursor-pointer items-center justify-between gap-2 px-3 py-2 text-xs'
                >
                  <span className='flex min-w-0 items-center gap-2'>
                    <Checkbox
                      checked={draftIds.has(row.id)}
                      onCheckedChange={(checked) =>
                        toggleChannel(row.id, Boolean(checked))
                      }
                    />
                    <span className='truncate font-medium'>{row.name}</span>
                    <span className='text-muted-foreground font-mono text-[11px]'>
                      #{row.id}
                    </span>
                    {row.status !== CHANNEL_STATUS.ENABLED && (
                      <Badge
                        variant='outline'
                        className='text-muted-foreground text-[10px]'
                      >
                        {t('Disabled')}
                      </Badge>
                    )}
                  </span>
                  <span className='text-muted-foreground max-w-44 truncate text-[11px]'>
                    {row.group}
                  </span>
                </label>
              )
            })
          )}
        </div>
      </div>
    </Dialog>
  )
}
