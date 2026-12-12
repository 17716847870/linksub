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
import { Monitor, Moon, Sun } from 'lucide-react'
import { useTranslation } from 'react-i18next'

import {
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
} from '@/components/ui/dropdown-menu'
import { useThemeCustomization } from '@/context/theme-customization-provider'
import { useTheme } from '@/context/theme-provider'

export function ThemeQuickSwitcher() {
  const { t } = useTranslation()
  const { supportsColorModes } = useThemeCustomization()
  const { theme, setTheme } = useTheme()
  if (!supportsColorModes) return null

  return (
    <>
      <DropdownMenuSeparator />
      <DropdownMenuRadioGroup
        value={theme}
        onValueChange={setTheme}
        aria-label={t('Select theme preference')}
      >
        <DropdownMenuRadioItem
          value='system'
          closeOnClick
          className='min-h-9 gap-2.5'
        >
          <Monitor aria-hidden='true' /> {t('Follow system')}
        </DropdownMenuRadioItem>
        <DropdownMenuRadioItem
          value='light'
          closeOnClick
          className='min-h-9 gap-2.5'
        >
          <Sun aria-hidden='true' /> {t('Light')}
        </DropdownMenuRadioItem>
        <DropdownMenuRadioItem
          value='dark'
          closeOnClick
          className='min-h-9 gap-2.5'
        >
          <Moon aria-hidden='true' /> {t('Dark')}
        </DropdownMenuRadioItem>
      </DropdownMenuRadioGroup>
    </>
  )
}
