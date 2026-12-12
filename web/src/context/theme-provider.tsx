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
  useSyncExternalStore,
} from 'react'

import { useThemeCustomization } from '@/context/theme-customization-provider'
import {
  readThemePreference,
  THEME_STORAGE_KEYS,
  writeThemePreference,
} from '@/lib/theme-storage'

type Theme = 'dark' | 'light' | 'system'
type ResolvedTheme = Exclude<Theme, 'system'>

const THEMES = new Set<Theme>(['dark', 'light', 'system'])
const SYSTEM_DARK = '(prefers-color-scheme: dark)'

type ThemeProviderState = {
  resolvedTheme: ResolvedTheme
  theme: Theme
  setTheme: (theme: Theme) => void
}

const DEFAULT_MODE = 'light'

const ThemeContext = createContext<ThemeProviderState>({
  resolvedTheme: DEFAULT_MODE,
  theme: DEFAULT_MODE,
  setTheme: () => {},
})

function subscribeToSystemTheme(onChange: () => void) {
  const media = window.matchMedia(SYSTEM_DARK)
  media.addEventListener('change', onChange)
  return () => media.removeEventListener('change', onChange)
}

function getSystemTheme(): ResolvedTheme {
  return window.matchMedia(SYSTEM_DARK).matches ? 'dark' : 'light'
}

function skipSystemTheme() {
  return () => {}
}

export function ThemeProvider(props: { children: React.ReactNode }) {
  const { supportsColorModes } = useThemeCustomization()
  // Fixed dark themes must not overwrite the user's last glass preference.
  const [preference, setPreference] = useState<Theme>(() =>
    readThemePreference(THEME_STORAGE_KEYS.mode, THEMES, DEFAULT_MODE)
  )
  const theme = supportsColorModes ? preference : 'dark'
  const resolvedTheme = useSyncExternalStore(
    theme === 'system' ? subscribeToSystemTheme : skipSystemTheme,
    theme === 'system' ? getSystemTheme : () => theme
  )

  useLayoutEffect(() => {
    const root = document.documentElement
    root.classList.toggle('dark', resolvedTheme === 'dark')
    root.classList.toggle('light', resolvedTheme === 'light')
    document
      .querySelector('meta[name="theme-color"]')
      ?.setAttribute('content', resolvedTheme === 'dark' ? '#020817' : '#fff')
  }, [resolvedTheme])

  const setTheme = useCallback(
    (mode: Theme) => {
      if (!supportsColorModes) return
      setPreference(mode)
      writeThemePreference(THEME_STORAGE_KEYS.mode, mode)
    },
    [supportsColorModes]
  )

  const value = useMemo(
    () => ({ resolvedTheme, theme, setTheme }),
    [resolvedTheme, theme, setTheme]
  )
  return <ThemeContext value={value}>{props.children}</ThemeContext>
}

// eslint-disable-next-line react-refresh/only-export-components
export const useTheme = () => useContext(ThemeContext)
