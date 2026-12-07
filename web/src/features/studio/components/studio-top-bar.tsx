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
import { Clock, Compass, FolderEdit, KeyRound, Plus } from 'lucide-react'
import { useTranslation } from 'react-i18next'

import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import type { ApiKey } from '@/features/keys/types'

import type { StudioGroup, StudioGroupFilter } from '../types'

type StudioTopBarProps = {
  groups: StudioGroup[]
  defaultCount: number
  totalCount: number
  selectedGroup: StudioGroupFilter
  onSelectGroup: (group: StudioGroupFilter) => void
  onOpenCreateGroup: () => void
  onOpenManageGroups: () => void
  apiKeys: ApiKey[]
  isLoadingKeys: boolean
  selectedTokenId: number | null
  onSelectToken: (tokenId: number) => void
  retentionDays: number
}

export function StudioTopBar(props: StudioTopBarProps) {
  const { t } = useTranslation()

  const groupItems = [
    {
      value: 'all',
      label: `${t('All groups')} (${props.totalCount})`,
    },
    {
      value: '0',
      label: `${t('Default group')} (${props.defaultCount})`,
    },
    ...props.groups.map((group) => ({
      value: String(group.id),
      label: `${group.name} (${group.item_count})`,
    })),
  ]

  const activeGroupValue = String(props.selectedGroup)

  const enabledKeys = props.apiKeys.filter((key) => key.status === 1)
  const keyItems = enabledKeys.map((key) => {
    const groupLabel = key.group ? ` · ${key.group}` : ''
    return {
      value: String(key.id),
      label: `${key.name}${groupLabel}`,
    }
  })

  return (
    <header className='bg-background/95 supports-[backdrop-filter]:bg-background/80 flex flex-wrap items-center justify-between gap-3 border-b px-4 py-2.5 backdrop-blur'>
      <div className='flex flex-wrap items-center gap-2'>
        <span className='text-muted-foreground text-xs font-medium'>
          {t('Group')}
        </span>
        <Select
          items={groupItems}
          value={activeGroupValue}
          onValueChange={(value) => {
            if (value === null) return
            if (value === 'all') {
              props.onSelectGroup('all')
              return
            }
            const parsed = Number(value)
            if (Number.isInteger(parsed) && parsed >= 0) {
              props.onSelectGroup(parsed)
            }
          }}
        >
          <SelectTrigger
            aria-label={t('Studio group')}
            className='min-w-40 sm:w-48'
            size='sm'
          >
            <SelectValue />
          </SelectTrigger>
          <SelectContent alignItemWithTrigger={false}>
            <SelectGroup>
              {groupItems.map((item) => (
                <SelectItem key={item.value} value={item.value}>
                  {item.label}
                </SelectItem>
              ))}
            </SelectGroup>
          </SelectContent>
        </Select>

        <Button
          type='button'
          variant='ghost'
          size='sm'
          onClick={props.onOpenManageGroups}
        >
          <FolderEdit className='size-4' aria-hidden='true' />
          <span>{t('Edit groups')}</span>
        </Button>

        <Button
          type='button'
          variant='outline'
          size='sm'
          onClick={props.onOpenCreateGroup}
        >
          <Plus className='size-4' aria-hidden='true' />
          <span>{t('New group')}</span>
        </Button>
      </div>

      <div className='flex flex-wrap items-center gap-2'>
        {enabledKeys.length > 0 ? (
          <Select
            items={keyItems}
            value={
              props.selectedTokenId !== null
                ? String(props.selectedTokenId)
                : ''
            }
            onValueChange={(value) => {
              if (!value) return
              const parsed = Number(value)
              if (Number.isInteger(parsed) && parsed > 0) {
                props.onSelectToken(parsed)
              }
            }}
          >
            <SelectTrigger
              aria-label={t('API key for generation')}
              className='max-w-64 min-w-44'
              size='sm'
            >
              <KeyRound
                className='text-muted-foreground size-3.5 shrink-0'
                aria-hidden='true'
              />
              <SelectValue placeholder={t('Select API key')} />
            </SelectTrigger>
            <SelectContent alignItemWithTrigger={false}>
              <SelectGroup>
                {keyItems.map((item) => (
                  <SelectItem key={item.value} value={item.value}>
                    {item.label}
                  </SelectItem>
                ))}
              </SelectGroup>
            </SelectContent>
          </Select>
        ) : (
          <Button
            variant='outline'
            size='sm'
            disabled={props.isLoadingKeys}
            nativeButton={false}
            render={<Link to='/keys' />}
          >
            <KeyRound className='size-3.5' aria-hidden='true' />
            <span>
              {props.isLoadingKeys
                ? t('Loading API keys...')
                : t('Create API key')}
            </span>
          </Button>
        )}

        <Button
          variant='ghost'
          size='sm'
          nativeButton={false}
          render={<Link to='/video-plaza' />}
        >
          <Compass className='size-3.5' aria-hidden='true' />
          <span>{t('Video Plaza')}</span>
        </Button>

        <Badge
          variant='outline'
          className='gap-1.5 border-amber-500/30 bg-amber-500/10 font-normal text-amber-700 dark:text-amber-300'
        >
          <Clock className='size-3.5 shrink-0' aria-hidden='true' />
          <span>
            {t('Kept for {{days}} days · Auto-delete', {
              days: props.retentionDays,
            })}
          </span>
        </Badge>
      </div>
    </header>
  )
}
