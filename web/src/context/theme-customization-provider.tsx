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
import {
  createContext,
  useCallback,
  useContext,
  useLayoutEffect,
  useMemo,
  useState,
} from 'react'

import {
  THEME_PRESETS,
  THEME_PRESET_VALUES,
  type ThemePreset,
} from '@/lib/theme-customization'
import {
  readThemePreference,
  THEME_STORAGE_KEYS,
  writeThemePreference,
} from '@/lib/theme-storage'

type ThemeCustomizationContextType = {
  customization: { preset: ThemePreset; radius: 'default' }
  supportsColorModes: boolean
  setPreset: (preset: ThemePreset) => void
}

const DEFAULT_PRESET: ThemePreset = 'liquid-glass'

const ThemeCustomizationContext = createContext<ThemeCustomizationContextType>({
  customization: { preset: DEFAULT_PRESET, radius: 'default' },
  supportsColorModes: true,
  setPreset: () => {},
})

export function ThemeCustomizationProvider(props: {
  children: React.ReactNode
}) {
  const [preset, setCurrentPreset] = useState<ThemePreset>(() =>
    readThemePreference(
      THEME_STORAGE_KEYS.preset,
      THEME_PRESET_VALUES,
      DEFAULT_PRESET
    )
  )

  useLayoutEffect(() => {
    const body = document.body
    if (preset === 'default') body.removeAttribute('data-theme-preset')
    else body.dataset.themePreset = preset

    // Retired controls should not leave an old font, density or radius locked in.
    body.dataset.themeFont = 'system'
    body.dataset.themeContentLayout = 'full'
    body.removeAttribute('data-theme-radius')
    body.removeAttribute('data-theme-scale')
  }, [preset])

  const setPreset = useCallback((value: ThemePreset) => {
    setCurrentPreset(value)
    writeThemePreference(THEME_STORAGE_KEYS.preset, value)
  }, [])

  const value = useMemo<ThemeCustomizationContextType>(
    () => ({
      customization: { preset, radius: 'default' },
      supportsColorModes: THEME_PRESETS.some(
        (item) => item.value === preset && item.supportsColorModes
      ),
      setPreset,
    }),
    [preset, setPreset]
  )

  return (
    <ThemeCustomizationContext value={value}>
      {props.children}
    </ThemeCustomizationContext>
  )
}

// eslint-disable-next-line react-refresh/only-export-components
export function useThemeCustomization() {
  return useContext(ThemeCustomizationContext)
}
