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
import { useTranslation } from 'react-i18next'

import { CopyButton } from '@/components/copy-button'
import { LoadingState } from '@/components/loading-state'
import {
  Item,
  ItemActions,
  ItemContent,
  ItemDescription,
  ItemGroup,
  ItemTitle,
} from '@/components/ui/item'
import { useApiInfo } from '@/features/dashboard/hooks/use-status-data'
import { useStatus } from '@/hooks/use-status'
import { cn } from '@/lib/utils'

export function ApiAddresses(props: { inline?: boolean }) {
  const { t } = useTranslation()
  const { status, loading } = useStatus()
  const { items } = useApiInfo()
  const serverAddress =
    (typeof status?.server_address === 'string' &&
      status.server_address.trim()) ||
    ''
  const addresses = items.length
    ? items
    : [
        {
          url: serverAddress || window.location.origin,
          route: serverAddress ? t('Default API address') : t('Current domain'),
          description: '',
        },
      ]

  if (loading) {
    return <LoadingState inline size='sm' message={t('Loading...')} />
  }

  return (
    <ItemGroup
      aria-label={t('API Addresses')}
      className={cn(
        props.inline &&
          'max-h-36 min-w-0 flex-1 flex-row flex-wrap gap-2 overflow-y-auto'
      )}
    >
      {addresses.map((address) => (
        <Item
          key={`${address.route}:${address.url}`}
          role='listitem'
          variant={props.inline ? 'outline' : 'muted'}
          size='xs'
          className={cn(
            'flex-nowrap items-start',
            props.inline &&
              'bg-muted/30 w-auto max-w-full items-center gap-1 py-1'
          )}
        >
          <ItemContent
            className={cn(
              'min-w-0 gap-1',
              props.inline && 'flex-row flex-wrap items-center gap-x-2'
            )}
          >
            <ItemTitle
              title={address.route}
              className={cn(
                'line-clamp-none break-all',
                props.inline && 'text-xs'
              )}
            >
              {address.route}
            </ItemTitle>
            {props.inline && (
              <span aria-hidden='true' className='text-border'>
                |
              </span>
            )}
            <code
              className={cn(
                'text-xs break-all select-text',
                props.inline && 'text-muted-foreground'
              )}
            >
              {address.url}
            </code>
            {!props.inline && address.description && (
              <ItemDescription className='line-clamp-none break-words'>
                {address.description}
              </ItemDescription>
            )}
          </ItemContent>
          <ItemActions>
            <CopyButton
              value={address.url}
              size='sm'
              className={props.inline ? 'size-6 p-0' : undefined}
              tooltip={t('Copy API URL')}
              aria-label={`${t('Copy API URL')}: ${address.url}`}
            />
          </ItemActions>
        </Item>
      ))}
    </ItemGroup>
  )
}
