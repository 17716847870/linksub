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
import { cleanup, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { ThemeProvider } from '@/context/theme-provider'
import { api } from '@/lib/api'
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
  client.clear()
  useAuthStore.getState().auth.reset()
  useSystemConfigStore.setState(useSystemConfigStore.getInitialState(), true)
  vi.restoreAllMocks()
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
      <ThemeProvider>
        <RouterProvider router={router} />
      </ThemeProvider>
    </QueryClientProvider>
  )
}

describe('LinkSub hardcoded homepage', () => {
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
        name: 'Welcome to linksub.fun API',
      })
    ).toBeVisible()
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
