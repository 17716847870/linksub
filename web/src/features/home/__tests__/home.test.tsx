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
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import {
  createMemoryHistory,
  createRootRoute,
  createRouter,
  RouterProvider,
} from '@tanstack/react-router'
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { ThemeCustomizationProvider } from '@/context/theme-customization-provider'
import { ThemeProvider } from '@/context/theme-provider'
import { api } from '@/lib/api'
import { STATUS_QUERY_KEY } from '@/lib/status-query'
import { THEME_STORAGE_KEYS } from '@/lib/theme-storage'
import { useAuthStore } from '@/stores/auth-store'
import { useSystemConfigStore } from '@/stores/system-config-store'

import { Home } from '../index'

let client: QueryClient

beforeEach(() => {
  window.localStorage.clear()
  useAuthStore.getState().auth.reset()
  useSystemConfigStore.setState(useSystemConfigStore.getInitialState(), true)
  client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  vi.spyOn(api, 'get').mockImplementation(async (url) => {
    if (url === '/api/home_page_content') {
      throw new Error('Home should not fetch custom home_page_content')
    }
    if (url === '/api/notice') {
      return { data: { success: true, data: '' } }
    }
    return { data: { success: true, data: {} } }
  })
})

afterEach(() => {
  cleanup()
  for (const name of document.body.getAttributeNames()) {
    if (name.startsWith('data-theme-')) document.body.removeAttribute(name)
  }
  document.documentElement.classList.remove('light', 'dark')
  client.clear()
  useAuthStore.getState().auth.reset()
  useSystemConfigStore.setState(useSystemConfigStore.getInitialState(), true)
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

async function renderHome() {
  const rootRoute = createRootRoute({ component: Home })
  const router = createRouter({
    routeTree: rootRoute,
    history: createMemoryHistory({ initialEntries: ['/'] }),
  })
  await router.load()
  return render(
    <QueryClientProvider client={client}>
      <ThemeCustomizationProvider>
        <ThemeProvider>
          <RouterProvider router={router} />
        </ThemeProvider>
      </ThemeCustomizationProvider>
    </QueryClientProvider>
  )
}

describe('LinkSub hardcoded homepage', () => {
  it('keeps the first view usable before the saved model downloads in idle time', async () => {
    localStorage.setItem(THEME_STORAGE_KEYS.artwork, 'gemini')
    vi.stubGlobal('WebGL2RenderingContext', class {})
    const idle = vi.fn<(start: () => void) => number>().mockReturnValue(1)
    vi.stubGlobal('requestIdleCallback', idle)
    vi.stubGlobal('cancelIdleCallback', vi.fn())
    const download = vi
      .fn<typeof fetch>()
      .mockResolvedValue(new Response(null, { status: 503 }))
    vi.stubGlobal('fetch', download)

    await renderHome()
    const poster = screen.getByRole('img', { name: 'Gemini 3D character' })
    expect(poster).toBeVisible()
    expect(screen.getByRole('link', { name: 'Open console' })).toHaveAttribute(
      'href',
      '/dashboard'
    )
    expect(
      screen.queryByRole('status', { name: 'Gemini 3D character' })
    ).toBeNull()
    fireEvent.load(poster)
    await waitFor(() => expect(idle).toHaveBeenCalled())
    expect(download).not.toHaveBeenCalled()
    idle.mock.calls[0][0]()
    await waitFor(() => expect(download).toHaveBeenCalled())
    expect(String(download.mock.calls[0][0])).toContain('gemini.glb')
    expect(poster).toBeVisible()
  })

  it('shows loading only for the selected character, cancels stale downloads and retains the poster on failure', async () => {
    vi.stubGlobal('WebGL2RenderingContext', class {})
    const download = vi
      .fn<typeof fetch>()
      .mockImplementationOnce(() => new Promise<Response>(() => {}))
      .mockRejectedValue(new Error('Offline'))
    vi.stubGlobal('fetch', download)
    const user = userEvent.setup()
    await renderHome()
    await user.click(screen.getByRole('button', { name: 'GPT' }))
    const loading = screen.getByRole('status', { name: 'GPT 3D character' })
    expect(loading).toHaveTextContent('Loading')
    fireEvent.load(screen.getByRole('img', { name: 'GPT 3D character' }))
    await waitFor(() => expect(download).toHaveBeenCalled())
    expect(loading).toBeVisible()
    const signal = download.mock.calls[0][1]?.signal

    await user.click(screen.getByRole('button', { name: 'Claude' }))
    expect(signal?.aborted).toBe(true)
    expect(loading).not.toBeInTheDocument()
    const poster = screen.getByRole('img', { name: 'Claude 3D character' })
    fireEvent.load(poster)
    await waitFor(() =>
      expect(
        screen.queryByRole('status', { name: 'Claude 3D character' })
      ).toBeNull()
    )
    expect(poster).toBeVisible()
    expect(
      screen.getByRole('button', { name: 'Claude', pressed: true })
    ).toBeEnabled()
  })

  it('finishes switching when the preview loads without WebGL', async () => {
    vi.stubGlobal('WebGL2RenderingContext', undefined)
    const user = userEvent.setup()
    await renderHome()
    await user.click(screen.getByRole('button', { name: 'Gemini' }))
    const loading = screen.getByRole('status', { name: 'Gemini 3D character' })
    const poster = screen.getByRole('img', { name: 'Gemini 3D character' })
    fireEvent.load(poster)
    expect(loading).not.toBeInTheDocument()
    expect(poster).toBeVisible()
  })

  it('offers DeepSeek, GPT, Claude and Gemini on light glass and switches with the keyboard', async () => {
    const user = userEvent.setup()
    await renderHome()
    expect(document.body).toHaveAttribute('data-theme-preset', 'liquid-glass')
    expect(document.documentElement).toHaveClass('light')
    const picker = within(
      screen.getByRole('group', { name: 'Homepage artwork' })
    )
    expect(picker.getAllByRole('button')).toHaveLength(4)
    const character = picker.getByRole('button', {
      name: 'DeepSeek',
      pressed: true,
    })
    const gpt = picker.getByRole('button', { name: 'GPT', pressed: false })
    expect(
      screen.getByRole('img', { name: 'DeepSeek 3D character' })
    ).toBeVisible()
    expect(document.querySelector('.linksub-core')).not.toBeInTheDocument()
    character.focus()
    await user.keyboard('{ArrowRight}{Enter}')
    expect(character).toHaveAttribute('aria-pressed', 'false')
    expect(gpt).toHaveFocus()
    expect(gpt).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByRole('slider')).toHaveAccessibleName('GPT 3D character')
    await user.keyboard('{ArrowRight}{Enter}')
    expect(
      picker.getByRole('button', { name: 'Claude', pressed: true })
    ).toHaveFocus()
    expect(screen.getByRole('slider')).toHaveAccessibleName(
      'Claude 3D character'
    )
    await user.keyboard('{ArrowRight}{Enter}')
    expect(
      picker.getByRole('button', { name: 'Gemini', pressed: true })
    ).toHaveFocus()
    expect(screen.getByRole('slider')).toHaveAccessibleName(
      'Gemini 3D character'
    )
    await user.keyboard('{ArrowLeft}{ArrowLeft}{ArrowLeft}{Enter}')
    expect(character).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByRole('slider')).toHaveAccessibleName(
      'DeepSeek 3D character'
    )
  })

  it('falls back to DeepSeek for an unknown artwork and can still switch if saving fails', async () => {
    const user = userEvent.setup()
    localStorage.setItem(THEME_STORAGE_KEYS.preset, 'liquid-glass')
    localStorage.setItem(THEME_STORAGE_KEYS.artwork, 'unknown')
    await renderHome()
    expect(
      screen.getByRole('button', { name: 'DeepSeek', pressed: true })
    ).toBeVisible()
    const setItem = Storage.prototype.setItem
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(function (
      this: Storage,
      key,
      value
    ) {
      if (key === THEME_STORAGE_KEYS.artwork) throw new Error('Storage full')
      setItem.call(this, key, value)
    })
    await user.click(screen.getByRole('button', { name: 'GPT' }))
    expect(screen.getByRole('img', { name: 'GPT 3D character' })).toBeVisible()
  })

  it.each(['GPT', 'Claude', 'Gemini'])(
    'remembers %s and resets rotation when switching characters',
    async (name) => {
      const user = userEvent.setup()
      const first = await renderHome()
      await user.click(screen.getByRole('button', { name }))
      expect(
        screen.getByRole('img', { name: `${name} 3D character` })
      ).toBeVisible()
      first.unmount()

      await renderHome()
      expect(screen.getByRole('button', { name, pressed: true })).toBeVisible()
      const model = screen.getByRole('slider', { name: `${name} 3D character` })
      model.focus()
      await user.keyboard('{ArrowRight}')
      expect(model).toHaveAttribute('aria-valuenow', '15')
      await user.click(screen.getByRole('button', { name: 'DeepSeek' }))
      expect(
        screen.getByRole('slider', { name: 'DeepSeek 3D character' })
      ).toHaveAttribute('aria-valuenow', '0')
      expect(
        screen.queryByRole('img', { name: `${name} 3D character` })
      ).not.toBeInTheDocument()
    }
  )

  it('rotates the character with the keyboard and returns to the front with Home', async () => {
    const user = userEvent.setup()
    localStorage.setItem(THEME_STORAGE_KEYS.preset, 'liquid-glass')
    localStorage.setItem(THEME_STORAGE_KEYS.artwork, 'deepseek')
    await renderHome()
    const model = screen.getByRole('slider', { name: 'DeepSeek 3D character' })
    model.focus()
    await user.keyboard('{ArrowLeft}')
    expect(model).toHaveAttribute('aria-valuenow', '345')
    await user.keyboard('{Home}')
    expect(model).toHaveAttribute('aria-valuenow', '0')
  })

  it('keeps the tech scene independent of the saved glass artwork', async () => {
    localStorage.setItem(THEME_STORAGE_KEYS.preset, 'default')
    localStorage.setItem(THEME_STORAGE_KEYS.artwork, 'deepseek')
    await renderHome()
    expect(
      screen.queryByRole('group', { name: 'Homepage artwork' })
    ).not.toBeInTheDocument()
    expect(screen.getByRole('main').querySelector('canvas')).toBeVisible()
  })

  it('falls back to DeepSeek for a saved ring across theme changes and reloads', async () => {
    const user = userEvent.setup()
    localStorage.setItem(THEME_STORAGE_KEYS.preset, 'default')
    localStorage.setItem(THEME_STORAGE_KEYS.mode, 'dark')
    localStorage.setItem(THEME_STORAGE_KEYS.artwork, 'ring')
    const first = await renderHome()
    const toggle = () =>
      screen.getAllByRole('button', { name: 'Toggle theme' })[0]
    expect(document.querySelector('.linksub-core img')).toBeVisible()
    await user.click(toggle())
    const glass = await screen.findByRole('menuitemradio', {
      name: 'preset.liquid-glass',
    })
    glass.focus()
    await user.keyboard('{Enter}')
    expect(document.body).toHaveAttribute('data-theme-preset', 'liquid-glass')
    expect(
      screen.getByRole('button', { name: 'DeepSeek', pressed: true })
    ).toBeVisible()
    expect(document.querySelector('.linksub-core')).not.toBeInTheDocument()
    expect(toggle()).toHaveAttribute('aria-expanded', 'false')

    first.unmount()
    await renderHome()
    expect(document.body).toHaveAttribute('data-theme-preset', 'liquid-glass')
    expect(
      screen.getByRole('img', { name: 'DeepSeek 3D character' })
    ).toBeVisible()
    await user.click(toggle())
    expect(
      await screen.findByRole('menuitemradio', { name: 'preset.liquid-glass' })
    ).toHaveAttribute('aria-checked', 'true')
    await user.click(
      screen.getByRole('menuitemradio', { name: 'preset.default' })
    )
    expect(document.body).not.toHaveAttribute('data-theme-preset')
    expect(document.documentElement).toHaveClass('dark')
    expect(document.querySelector('.linksub-core img')).toBeVisible()
  })

  it('renders tutorials, recharge shops, 6-step guide, Xianyu notice, redemption path, and QQ group without fetching custom home content', async () => {
    const user = userEvent.setup()
    const writeText = vi.fn().mockResolvedValue(undefined)
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText },
    })

    await renderHome()

    expect(
      screen.getByRole('heading', {
        level: 1,
        name: 'One unified API Many models',
      })
    ).toBeVisible()
    expect(screen.getByText('Welcome to linksub.fun API')).toBeVisible()
    expect(api.get).not.toHaveBeenCalledWith('/api/home_page_content')

    const tutorialLinks = screen.getAllByRole('link', {
      name: /Setup Tutorials/,
    })
    expect(tutorialLinks.length).toBeGreaterThanOrEqual(2)
    for (const link of tutorialLinks) {
      expect(link).toHaveAttribute('href', 'https://docs.linksub.fun/')
      expect(link).toHaveAttribute('target', '_blank')
      expect(link).toHaveAttribute('rel', 'noopener noreferrer')
    }

    const noFeeShopLink = screen.getByRole('link', {
      name: /Buy Code Now \(No Fee\)/,
    })
    expect(noFeeShopLink).toHaveAttribute(
      'href',
      'https://catfk.com/shop/7WX96HH0'
    )
    expect(noFeeShopLink).toHaveAttribute('target', '_blank')
    expect(noFeeShopLink).toHaveAttribute('rel', 'noopener noreferrer')

    const feeShopLink = screen.getByRole('link', {
      name: /Buy Code Now \(3% Fee\)/,
    })
    expect(feeShopLink).toHaveAttribute('href', 'https://wzyp.cn/shop/BZ43XQTY')
    expect(feeShopLink).toHaveAttribute('target', '_blank')
    expect(feeShopLink).toHaveAttribute('rel', 'noopener noreferrer')

    const qqJoinLinks = screen.getAllByRole('link', {
      name: /Click here to join QQ Group \(1070317601\)/,
    })
    expect(qqJoinLinks).toHaveLength(2)
    for (const link of qqJoinLinks) {
      expect(link).toHaveAttribute('href', 'https://qm.qq.com/q/ZsdaouHBGU')
      expect(link).toHaveAttribute('target', '_blank')
      expect(link).toHaveAttribute('rel', 'noopener noreferrer')
    }

    expect(screen.getByText('1070317601')).toBeVisible()
    expect(screen.getByText(/Xianyu buyers:/)).toBeVisible()
    expect(screen.getByText('Quota Redemption Path')).toBeVisible()
    expect(
      screen.getByText(/Please keep your redemption code safe/)
    ).toBeVisible()

    await user.click(
      screen.getByRole('button', { name: 'Copy QQ group number' })
    )
    expect(writeText).toHaveBeenCalledWith('1070317601')
  })

  it('offers the existing console and model square destinations in the hero', async () => {
    await renderHome()
    const main = within(screen.getByRole('main'))
    expect(main.getByRole('link', { name: 'Open console' })).toHaveAttribute(
      'href',
      '/dashboard'
    )
    expect(main.getByRole('link', { name: 'Model Square' })).toHaveAttribute(
      'href',
      '/pricing'
    )
  })

  it('omits hidden or restricted navigation shortcuts from the hero', async () => {
    client.setQueryData(STATUS_QUERY_KEY, {
      HeaderNavModules: JSON.stringify({
        console: false,
        pricing: { enabled: true, requireAuth: true },
      }),
    })
    await renderHome()
    const main = within(screen.getByRole('main'))
    expect(
      main.queryByRole('link', { name: 'Open console' })
    ).not.toBeInTheDocument()
    expect(
      main.queryByRole('link', { name: 'Model Square' })
    ).not.toBeInTheDocument()
  })

  it('keeps the three shortcuts stacked on mobile and side by side on desktop', async () => {
    await renderHome()
    const quick = screen.getByRole('region', { name: 'Quick access' })
    const cards = quick.querySelector('.grid')
    expect(cards).toHaveClass('grid-cols-1', 'md:grid-cols-3')
    expect(
      Array.from(quick.querySelectorAll('.grid a'), (link) =>
        link.getAttribute('href')
      )
    ).toEqual([
      'https://catfk.com/shop/7WX96HH0',
      '/sign-in',
      'https://docs.linksub.fun/',
    ])
  })

  it('removes animation controls when the system requests reduced motion', async () => {
    localStorage.setItem(THEME_STORAGE_KEYS.preset, 'default')
    await renderHome()
    expect(document.querySelector('.linksub-live')).not.toBeInTheDocument()
    expect(document.querySelector('.linksub-core img')).toBeVisible()
    expect(
      screen.queryByRole('button', { name: 'Pause animation' })
    ).not.toBeInTheDocument()
    expect(
      screen.getByRole('main').querySelector('[data-paused]')
    ).toHaveAttribute('data-paused', 'true')
  })

  it('keeps the current page and destinations when the compact header floats on scroll', async () => {
    await renderHome()
    const header = screen.getByRole('banner')
    const nav = within(header).getByRole('navigation')
    const current = nav.querySelector('a[aria-current="page"]')
    expect(current).toHaveAttribute('href', '/')
    const scroll = vi.spyOn(window, 'scrollY', 'get')
    scroll.mockReturnValue(120)
    fireEvent.scroll(window)
    expect(nav).toHaveClass('h-12', 'rounded-2xl')
    expect(current).toHaveAttribute('aria-current', 'page')
    expect(
      within(nav).getByRole('link', { name: 'Model Square' })
    ).toHaveAttribute('href', '/pricing')
    scroll.mockReturnValue(0)
    fireEvent.scroll(window)
    expect(nav).toHaveClass('h-16')
  })

  it('updates the navigation menu state when opened and closed with the keyboard', async () => {
    const user = userEvent.setup()
    await renderHome()
    const menu = screen.getByRole('button', { name: 'Toggle navigation menu' })
    expect(menu).toHaveAttribute('aria-expanded', 'false')
    menu.focus()
    await user.keyboard('{Enter}')
    expect(menu).toHaveAttribute('aria-expanded', 'true')
    await user.keyboard(' ')
    expect(menu).toHaveAttribute('aria-expanded', 'false')
  })

  it('routes the wallet shortcuts to sign-in when logged out and to wallet when logged in', async () => {
    await renderHome()

    const loggedOutWalletLinks = screen.getAllByRole('link', {
      name: /Go to Wallet/,
    })
    expect(loggedOutWalletLinks.length).toBeGreaterThanOrEqual(2)
    for (const link of loggedOutWalletLinks) {
      expect(link).toHaveAttribute('href', '/sign-in')
    }

    cleanup()
    useAuthStore.getState().auth.setUser({
      id: 1,
      username: 'linksub-user',
      role: 1,
    })

    await renderHome()

    const loggedInWalletLinks = screen.getAllByRole('link', {
      name: /Go to Wallet/,
    })
    expect(loggedInWalletLinks.length).toBeGreaterThanOrEqual(2)
    for (const link of loggedInWalletLinks) {
      expect(link).toHaveAttribute('href', '/wallet')
    }
  })
})
