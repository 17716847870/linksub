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
import { act, cleanup, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { ConfigDrawer } from '@/components/config-drawer'
import { ThemeSwitch } from '@/components/theme-switch'
import { ThemeCustomizationProvider } from '@/context/theme-customization-provider'
import { ThemeProvider, useTheme } from '@/context/theme-provider'
import { initializeFrontendCache } from '@/lib/frontend-cache'
import { THEME_STORAGE_KEYS as keys } from '@/lib/theme-storage'

function ThemeStatus() {
  const { resolvedTheme } = useTheme()
  return <output aria-label='Rendered mode'>{resolvedTheme}</output>
}

function ThemeFixture(props: { console?: boolean }) {
  return (
    <ThemeCustomizationProvider>
      <ThemeProvider>
        {props.console ? <ConfigDrawer /> : <ThemeSwitch />}
        <ThemeStatus />
      </ThemeProvider>
    </ThemeCustomizationProvider>
  )
}

beforeEach(() => {
  localStorage.clear()
})

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  localStorage.clear()
  document.cookie = 'theme_preset=; path=/; max-age=0'
  document.cookie = 'vite-ui-theme=; path=/; max-age=0'
  document.documentElement.classList.remove('light', 'dark')
  for (const name of document.body.getAttributeNames()) {
    if (name.startsWith('data-theme-')) document.body.removeAttribute(name)
  }
})

describe('theme preferences', () => {
  it('tracks system changes only while glass is set to follow the system', async () => {
    const media = Object.assign(new EventTarget(), { matches: false })
    vi.spyOn(window, 'matchMedia').mockReturnValue(media as MediaQueryList)
    localStorage.setItem(keys.preset, 'liquid-glass')
    localStorage.setItem(keys.mode, 'dark')
    const user = userEvent.setup()
    render(<ThemeFixture />)
    const toggle = screen.getByRole('button', { name: 'Toggle theme' })
    await user.click(toggle)
    await user.click(
      await screen.findByRole('menuitemradio', { name: 'Follow system' })
    )
    expect(document.documentElement).toHaveClass('light')
    expect(localStorage.getItem(keys.mode)).toBe('system')
    act(() => {
      media.matches = true
      media.dispatchEvent(new Event('change'))
    })
    expect(document.documentElement).toHaveClass('dark')
    expect(screen.getByLabelText('Rendered mode')).toHaveTextContent('dark')
    await user.click(toggle)
    await user.click(await screen.findByRole('menuitemradio', { name: 'Dark' }))
    act(() => {
      media.matches = false
      media.dispatchEvent(new Event('change'))
    })
    expect(document.documentElement).toHaveClass('dark')
  })

  it.each(['', 'unknown', 'rose-garden', 'anthropic'])(
    'uses light glass when the previous preset is %j and ignores retired options',
    (preset) => {
      localStorage.setItem(keys.preset, preset)
      localStorage.setItem(keys.mode, 'invalid')
      localStorage.setItem(keys.font, 'serif')
      localStorage.setItem(keys.radius, 'none')
      localStorage.setItem(keys.scale, 'xl')
      localStorage.setItem(keys.contentLayout, 'centered')
      render(<ThemeFixture />)
      expect(document.documentElement).toHaveClass('light')
      expect(screen.getByLabelText('Rendered mode')).toHaveTextContent('light')
      expect(document.body).toHaveAttribute('data-theme-preset', 'liquid-glass')
      expect(document.body).toHaveAttribute('data-theme-font', 'system')
      expect(document.body).not.toHaveAttribute('data-theme-radius')
      expect(document.body).not.toHaveAttribute('data-theme-scale')
      expect(document.body).toHaveAttribute('data-theme-content-layout', 'full')
    }
  )

  it('ignores legacy cookies and only offers two presets on Tech', async () => {
    localStorage.setItem(keys.preset, 'default')
    document.cookie = 'theme_preset=liquid-glass; path=/'
    document.cookie = 'vite-ui-theme=light; path=/'
    const user = userEvent.setup()
    render(<ThemeFixture console />)
    await user.click(
      screen.getByRole('button', { name: 'Open theme settings' })
    )
    const items = await screen.findAllByRole('menuitemradio')
    expect(items).toHaveLength(2)
    expect(items[0]).toHaveAccessibleName('preset.default')
    expect(items[0]).toHaveAttribute('aria-checked', 'true')
    expect(items[1]).toHaveAccessibleName('preset.liquid-glass')
    expect(document.documentElement).toHaveClass('dark')
  })

  it('keeps the glass mode across preset changes and remounts in the console', async () => {
    const user = userEvent.setup()
    const first = render(<ThemeFixture />)
    const open = () =>
      user.click(screen.getByRole('button', { name: 'Toggle theme' }))
    const select = async (name: string) =>
      user.click(await screen.findByRole('menuitemradio', { name }))

    expect(document.body).toHaveAttribute('data-theme-preset', 'liquid-glass')
    expect(document.documentElement).toHaveClass('light')
    await open()
    expect(await screen.findAllByRole('menuitemradio')).toHaveLength(5)
    expect(
      screen.getByRole('menuitemradio', { name: 'Light' })
    ).toHaveAttribute('aria-checked', 'true')
    await select('Dark')
    expect(document.documentElement).toHaveClass('dark')
    expect(localStorage.getItem(keys.mode)).toBe('dark')
    await open()
    await select('Light')
    await open()
    await select('preset.default')
    expect(document.documentElement).toHaveClass('dark')
    expect(localStorage.getItem(keys.mode)).toBe('light')
    expect(localStorage.getItem(keys.preset)).toBe('default')
    first.unmount()

    render(<ThemeFixture console />)
    expect(document.documentElement).toHaveClass('dark')
    await user.click(
      screen.getByRole('button', { name: 'Open theme settings' })
    )
    await select('preset.liquid-glass')
    expect(document.documentElement).toHaveClass('light')
    expect(screen.getByLabelText('Rendered mode')).toHaveTextContent('light')
    expect(document.body).toHaveAttribute('data-theme-preset', 'liquid-glass')
    expect(document.cookie).toBe('')
  })

  it('restores dark glass after frontend cache initialization', () => {
    localStorage.setItem(keys.preset, 'liquid-glass')
    localStorage.setItem(keys.mode, 'dark')
    localStorage.setItem('stale-ui-cache', 'old')
    initializeFrontendCache()
    initializeFrontendCache()
    render(<ThemeFixture />)
    expect(document.body).toHaveAttribute('data-theme-preset', 'liquid-glass')
    expect(document.documentElement).toHaveClass('dark')
    expect(localStorage.getItem('stale-ui-cache')).toBeNull()
  })

  it('renders light glass when reading local storage fails', () => {
    vi.spyOn(localStorage, 'getItem').mockImplementation(() => {
      throw new DOMException('Storage unavailable', 'SecurityError')
    })
    render(<ThemeFixture />)
    expect(document.documentElement).toHaveClass('light')
    expect(document.body).toHaveAttribute('data-theme-preset', 'liquid-glass')
  })

  it('still switches the displayed theme when storage writes fail', async () => {
    localStorage.setItem(keys.preset, 'default')
    vi.spyOn(localStorage, 'setItem').mockImplementation(() => {
      throw new DOMException('Storage full', 'QuotaExceededError')
    })
    vi.spyOn(localStorage, 'removeItem').mockImplementation(() => {
      throw new DOMException('Storage unavailable', 'SecurityError')
    })
    const user = userEvent.setup()
    render(<ThemeFixture />)
    const toggle = screen.getByRole('button', { name: 'Toggle theme' })
    await user.click(toggle)
    await user.click(
      await screen.findByRole('menuitemradio', { name: 'preset.liquid-glass' })
    )
    expect(document.documentElement).toHaveClass('light')
    await user.click(toggle)
    await user.click(
      await screen.findByRole('menuitemradio', { name: 'preset.default' })
    )
    expect(document.documentElement).toHaveClass('dark')
  })
})
