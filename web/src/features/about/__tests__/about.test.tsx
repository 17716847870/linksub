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

import { About } from '../index'

let client: QueryClient

beforeEach(() => {
  window.localStorage.clear()
  useAuthStore.getState().auth.reset()
  useSystemConfigStore.setState(useSystemConfigStore.getInitialState(), true)
  client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  vi.spyOn(api, 'get').mockImplementation(async (url) => {
    if (url === '/api/about') {
      throw new Error('About should not fetch custom /api/about content')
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

async function renderAbout() {
  const rootRoute = createRootRoute({ component: About })
  const router = createRouter({
    routeTree: rootRoute,
    history: createMemoryHistory({ initialEntries: ['/about'] }),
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

describe('LinkSub hardcoded About page', () => {
  it('renders both card shops, QQ group, customer support contacts with copy actions, and refund guarantee without calling /api/about', async () => {
    const user = userEvent.setup()
    const writeText = vi.fn().mockResolvedValue(undefined)
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText },
    })

    await renderAbout()

    expect(
      screen.getByRole('heading', { level: 1, name: 'About Us' })
    ).toBeVisible()
    expect(api.get).not.toHaveBeenCalledWith('/api/about')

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

    const qqJoinLink = screen.getByRole('link', {
      name: /One-Click Join QQ Group/,
    })
    expect(qqJoinLink).toHaveAttribute('href', 'https://qm.qq.com/q/ZsdaouHBGU')
    expect(qqJoinLink).toHaveAttribute('target', '_blank')
    expect(qqJoinLink).toHaveAttribute('rel', 'noopener noreferrer')

    expect(screen.getByText('1070317601')).toBeVisible()
    expect(screen.getByText('linksub_fun')).toBeVisible()
    expect(screen.getByText('1692732088')).toBeVisible()
    expect(
      screen.getAllByText('Thank you for your support and trust').length
    ).toBeGreaterThanOrEqual(2)
    expect(
      screen.getAllByText('Full refund if unsatisfied').length
    ).toBeGreaterThanOrEqual(2)

    await user.click(
      screen.getByRole('button', { name: 'Copy QQ group number' })
    )
    expect(writeText).toHaveBeenCalledWith('1070317601')

    await user.click(screen.getByRole('button', { name: 'Copy WeChat ID' }))
    expect(writeText).toHaveBeenCalledWith('linksub_fun')

    await user.click(screen.getByRole('button', { name: 'Copy support QQ' }))
    expect(writeText).toHaveBeenCalledWith('1692732088')
  })
})
