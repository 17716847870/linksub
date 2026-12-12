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
import { Moon, Sun } from 'lucide-react'
import type { ReactElement } from 'react'
import { useTranslation } from 'react-i18next'

import { ThemeQuickSwitcher } from '@/components/theme-quick-switcher'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { useThemeCustomization } from '@/context/theme-customization-provider'
import { THEME_PRESETS } from '@/lib/theme-customization'

export function ThemeSwitch(props: { trigger?: ReactElement }) {
  const { t } = useTranslation()
  const { customization, setPreset } = useThemeCustomization()

  return (
    <DropdownMenu modal={false}>
      <DropdownMenuTrigger
        render={
          props.trigger ?? (
            <Button
              variant='ghost'
              size='icon'
              className='h-9 w-9'
              title={t('Toggle theme')}
            >
              <Sun className='size-[1.2rem] scale-100 rotate-0 transition-all dark:scale-0 dark:-rotate-90' />
              <Moon className='absolute size-[1.2rem] scale-0 rotate-90 transition-all dark:scale-100 dark:rotate-0' />
              <span className='sr-only'>{t('Toggle theme')}</span>
            </Button>
          )
        }
      />
      <DropdownMenuContent
        align='end'
        className='w-max max-w-64 min-w-48 p-1.5'
      >
        <DropdownMenuGroup>
          <DropdownMenuLabel>{t('Theme')}</DropdownMenuLabel>
          <DropdownMenuRadioGroup
            value={customization.preset}
            onValueChange={setPreset}
            aria-label={t('Select theme preset')}
          >
            {THEME_PRESETS.map((preset) => (
              <DropdownMenuRadioItem
                key={preset.value}
                value={preset.value}
                closeOnClick
                className='min-h-9 gap-2.5'
              >
                <span
                  aria-hidden='true'
                  className='ring-foreground/10 size-4 shrink-0 rounded-full ring-1'
                  style={{
                    background: `linear-gradient(135deg, ${preset.swatches.join(', ')})`,
                  }}
                />
                {t(`preset.${preset.value}`)}
              </DropdownMenuRadioItem>
            ))}
          </DropdownMenuRadioGroup>
        </DropdownMenuGroup>
        <ThemeQuickSwitcher />
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
