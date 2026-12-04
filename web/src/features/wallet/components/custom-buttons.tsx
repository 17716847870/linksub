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

import { NavLinkItem } from '@/components/layout'
import { buttonVariants } from '@/components/ui/button'
import { cn } from '@/lib/utils'

import { parseWalletButtons } from '../lib/custom-buttons'

export function WalletCustomButtons(props: { value: unknown }) {
  const { t } = useTranslation()
  const buttons = parseWalletButtons(props.value)
  if (buttons.length === 0) return null
  return (
    <nav
      aria-label={t('Wallet buttons')}
      className='flex min-w-0 flex-wrap gap-2'
    >
      {buttons.map((button) => (
        <NavLinkItem
          key={button.id}
          link={{
            title: button.name,
            href: button.url,
            external: button.target === 'external',
          }}
          className={cn(
            buttonVariants({ variant: 'outline', size: 'sm' }),
            'h-auto min-h-8 max-w-full py-2 text-center whitespace-normal [overflow-wrap:anywhere]'
          )}
        />
      ))}
    </nav>
  )
}
