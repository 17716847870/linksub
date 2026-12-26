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
  createRoute,
  createRouter,
  RouterProvider,
} from '@tanstack/react-router'
import { cleanup, render, renderHook, screen } from '@testing-library/react'
import type { ReactNode } from 'react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

import { NavGroup } from '@/components/layout/components/nav-group'
import { SidebarProvider } from '@/components/ui/sidebar'
import { useSidebarConfig } from '@/hooks/use-sidebar-config'
import { useSidebarData } from '@/hooks/use-sidebar-data'
import { api } from '@/lib/api'

import { CustomNavigationPage } from '..'
import { parseCustomNavigation, toInternalRouterLink } from '../lib/config'

let client: QueryClient
const entries = [
  { id: 'docs', name: 'Knowledge base', url: 'https://docs.example.com' },
  { id: 'status', name: 'Service status', url: 'https://status.example.com' },
]
function Wrapper(props: { children: ReactNode }) {
  return (
    <QueryClientProvider client={client}>{props.children}</QueryClientProvider>
  )
}
beforeEach(() => {
  localStorage.clear()
  client = new QueryClient({
    defaultOptions: { queries: { retry: false, staleTime: Infinity } },
  })
  client.setQueryData(['status'], { CustomNavigation: JSON.stringify(entries) })
  vi.spyOn(api, 'get').mockResolvedValue({
    data: {
      success: true,
      data: { CustomNavigation: JSON.stringify(entries) },
    },
  })
})
afterEach(() => {
  cleanup()
  client.clear()
  vi.restoreAllMocks()
})

it('puts legacy pages in General without creating a separate group', () => {
  const { result } = renderHook(() => useSidebarData(), { wrapper: Wrapper })
  expect(
    result.current.navGroups.find((group) => group.id === 'custom')
  ).toBeUndefined()
  expect(
    result.current.navGroups
      .find((group) => group.id === 'general')
      ?.items.slice(-2)
  ).toEqual([
    expect.objectContaining({ title: 'Knowledge base', url: '/custom/docs' }),
    expect.objectContaining({ title: 'Service status', url: '/custom/status' }),
  ])
})

it('places each custom page in its selected group', () => {
  client.setQueryData(['status'], {
    CustomNavigation: JSON.stringify([
      { ...entries[0], group: 'personal' },
      { ...entries[1], group: 'general' },
    ]),
  })
  const { result } = renderHook(() => useSidebarData(), { wrapper: Wrapper })
  expect(
    result.current.navGroups
      .find((group) => group.id === 'personal')
      ?.items.at(-1)
  ).toEqual(
    expect.objectContaining({ title: 'Knowledge base', url: '/custom/docs' })
  )
  expect(
    result.current.navGroups
      .find((group) => group.id === 'general')
      ?.items.at(-1)
  ).toEqual(
    expect.objectContaining({ title: 'Service status', url: '/custom/status' })
  )
})

it('keeps same-origin pages isolated from console scripts', () => {
  client.setQueryData(['status'], {
    CustomNavigation: JSON.stringify([
      { ...entries[0], url: `${window.location.origin}/help` },
    ]),
  })
  render(<CustomNavigationPage navigationId='docs' />, { wrapper: Wrapper })
  expect(screen.getByTitle('Knowledge base')).toHaveAttribute(
    'sandbox',
    'allow-scripts allow-forms allow-popups allow-downloads'
  )
})

it('embeds the selected page and offers a safe external link', () => {
  render(<CustomNavigationPage navigationId='docs' />, { wrapper: Wrapper })
  const frame = screen.getByTitle('Knowledge base')
  expect(frame).toHaveAttribute('src', 'https://docs.example.com')
  expect(frame).toHaveAttribute('referrerpolicy', 'no-referrer')
  expect(frame).toHaveAttribute(
    'sandbox',
    'allow-scripts allow-forms allow-popups allow-downloads allow-same-origin'
  )
  expect(screen.getByRole('link', { name: 'Open in new tab' })).toHaveAttribute(
    'rel',
    'noopener noreferrer'
  )
})

it('switches the embedded page when navigating between entries', () => {
  const view = render(<CustomNavigationPage navigationId='docs' />, {
    wrapper: Wrapper,
  })
  view.rerender(<CustomNavigationPage navigationId='status' />)
  expect(screen.queryByTitle('Knowledge base')).not.toBeInTheDocument()
  expect(screen.getByTitle('Service status')).toHaveAttribute(
    'src',
    'https://status.example.com'
  )
})

it('shows a missing page state for a removed navigation ID', () => {
  render(<CustomNavigationPage navigationId='removed' />, { wrapper: Wrapper })
  expect(screen.getByText('Navigation page not found')).toBeInTheDocument()
  expect(document.querySelector('iframe')).not.toBeInTheDocument()
})

it.each([
  undefined,
  '',
  'bad JSON',
  '{}',
  'null',
  '[{"id":"docs","name":"Docs","url":"javascript:alert(1)"}]',
  '[{"id":"docs","name":"Docs","target":"internal","url":"https://example.com"}]',
  '[{"id":"docs","name":"Docs","target":"internal","url":"//example.com"}]',
  '[{"id":"docs","name":"Docs","target":"internal","url":"/custom/docs"}]',
  '[{"id":"docs","name":"Docs","target":"popup","url":"https://example.com"}]',
])('ignores malformed configuration %s', (raw) => {
  expect(parseCustomNavigation(raw)).toEqual([])
})
it('ignores duplicate IDs while keeping valid entries', () => {
  expect(
    parseCustomNavigation(JSON.stringify([entries[0], entries[0], entries[1]]))
  ).toEqual(entries)
})

it('shows loading until the navigation configuration is available', () => {
  client.removeQueries({ queryKey: ['status'] })
  vi.mocked(api.get).mockImplementation(() => new Promise(() => {}))
  render(<CustomNavigationPage navigationId='docs' />, { wrapper: Wrapper })
  expect(screen.getByText('Loading...')).toBeInTheDocument()
  expect(
    screen.queryByText('Navigation page not found')
  ).not.toBeInTheDocument()
})

it('shows an error when configuration cannot be loaded', async () => {
  client.removeQueries({ queryKey: ['status'] })
  vi.mocked(api.get).mockRejectedValue(new Error('Offline'))
  render(<CustomNavigationPage navigationId='docs' />, { wrapper: Wrapper })
  expect(
    await screen.findByText('Oops! Something went wrong')
  ).toBeInTheDocument()
  expect(document.querySelector('iframe')).not.toBeInTheDocument()
})

it('links internal custom navigation items directly and keeps them visible regardless of module toggles', () => {
  client.setQueryData(['status'], {
    CustomNavigation: JSON.stringify([
      {
        id: 'pricing-link',
        name: 'Model prices',
        target: 'internal',
        url: '/pricing',
        group: 'general',
      },
      {
        id: 'wallet-shortcut',
        name: 'Top up',
        target: 'internal',
        url: '/wallet?tab=redeem',
        group: 'personal',
      },
    ]),
    SidebarModulesAdmin: JSON.stringify({
      personal: { enabled: true, topup: false },
    }),
  })
  const { result } = renderHook(
    () => useSidebarConfig(useSidebarData().navGroups),
    { wrapper: Wrapper }
  )
  expect(
    result.current.find((group) => group.id === 'general')?.items.at(-1)
  ).toEqual(
    expect.objectContaining({
      id: 'custom:pricing-link',
      title: 'Model prices',
      url: '/pricing',
    })
  )
  expect(
    result.current.find((group) => group.id === 'personal')?.items.at(-1)
  ).toEqual(
    expect.objectContaining({
      id: 'custom:wallet-shortcut',
      title: 'Top up',
      url: '/wallet?tab=redeem',
    })
  )
})

it('redirects legacy /custom/:id visits to the internal route when switched to internal', async () => {
  client.setQueryData(['status'], {
    CustomNavigation: JSON.stringify([
      {
        id: 'about-link',
        name: 'About us',
        target: 'internal',
        url: '/about?from=sidebar#contact',
        group: 'personal',
      },
    ]),
  })
  const root = createRootRoute()
  const customRoute = createRoute({
    getParentRoute: () => root,
    path: '/custom/$navigationId',
    component: () => <CustomNavigationPage navigationId='about-link' />,
  })
  const aboutRoute = createRoute({
    getParentRoute: () => root,
    path: '/about',
    component: () => <h1>About destination</h1>,
  })
  const router = createRouter({
    routeTree: root.addChildren([customRoute, aboutRoute]),
    history: createMemoryHistory({ initialEntries: ['/custom/about-link'] }),
  })
  await router.load()
  render(
    <Wrapper>
      <RouterProvider router={router} />
    </Wrapper>
  )
  expect(
    await screen.findByRole('heading', { name: 'About destination' })
  ).toBeVisible()
  expect(router.state.location.pathname).toBe('/about')
  expect(router.state.location.hash).toBe('contact')
  expect(document.querySelector('iframe')).not.toBeInTheDocument()
})

it('splits query parameters and hashes for internal router links', () => {
  expect(toInternalRouterLink('/pricing')).toEqual({ to: '/pricing' })
  expect(toInternalRouterLink('/wallet?tab=redeem#code')).toEqual({
    to: '/wallet',
    search: { tab: 'redeem' },
    hash: 'code',
  })
})

it('opens external custom pages in a new tab instead of an iframe on mobile viewports', () => {
  const originalMatchMedia = window.matchMedia
  vi.spyOn(window, 'matchMedia').mockImplementation((query) => ({
    ...originalMatchMedia(query),
    matches: query === '(max-width: 767px)',
  }))
  const openSpy = vi.spyOn(window, 'open').mockReturnValue(null)

  render(<CustomNavigationPage navigationId='docs' />, { wrapper: Wrapper })

  expect(openSpy).toHaveBeenCalledTimes(1)
  expect(openSpy).toHaveBeenCalledWith(
    'https://docs.example.com',
    '_blank',
    'noopener,noreferrer'
  )
  expect(document.querySelector('iframe')).not.toBeInTheDocument()
  const link = screen.getByRole('link', { name: 'Open in new tab' })
  expect(link).toHaveAttribute('href', 'https://docs.example.com')
  expect(link).toHaveAttribute('target', '_blank')
  expect(link).toHaveAttribute('rel', 'noopener noreferrer')
})

it('opens external custom pages in a new tab on mobile user agents even on wide screens', () => {
  vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue(
    'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 Mobile Safari/537.36'
  )
  const openSpy = vi.spyOn(window, 'open').mockReturnValue(null)

  render(<CustomNavigationPage navigationId='docs' />, { wrapper: Wrapper })

  expect(openSpy).toHaveBeenCalledWith(
    'https://docs.example.com',
    '_blank',
    'noopener,noreferrer'
  )
  expect(document.querySelector('iframe')).not.toBeInTheDocument()
})

it('renders external custom sidebar items as new-tab links on mobile and embedded routes on desktop', async () => {
  const originalMatchMedia = window.matchMedia
  const sidebarItems = [
    {
      id: 'custom:docs',
      title: 'Knowledge base',
      url: '/custom/docs',
      externalUrl: 'https://docs.example.com',
    },
    {
      id: 'custom:pricing',
      title: 'Model prices',
      url: '/pricing',
    },
  ]
  const createSidebarRouter = async () => {
    const router = createRouter({
      routeTree: createRootRoute({
        component: () => (
          <SidebarProvider>
            <NavGroup title='General' items={sidebarItems} />
          </SidebarProvider>
        ),
      }),
      history: createMemoryHistory({ initialEntries: ['/'] }),
    })
    await router.load()
    return router
  }

  const desktopRouter = await createSidebarRouter()
  const desktopView = render(<RouterProvider router={desktopRouter} />)
  const desktopLink = await screen.findByRole('link', {
    name: 'Knowledge base',
  })
  expect(desktopLink).toHaveAttribute('href', '/custom/docs')
  expect(desktopLink).not.toHaveAttribute('target')
  desktopView.unmount()

  vi.spyOn(window, 'matchMedia').mockImplementation((query) => ({
    ...originalMatchMedia(query),
    matches: query === '(max-width: 767px)',
  }))
  const mobileRouter = await createSidebarRouter()
  render(<RouterProvider router={mobileRouter} />)
  const mobileExternalLink = await screen.findByRole('link', {
    name: 'Knowledge base',
  })
  expect(mobileExternalLink).toHaveAttribute('href', 'https://docs.example.com')
  expect(mobileExternalLink).toHaveAttribute('target', '_blank')
  expect(mobileExternalLink).toHaveAttribute('rel', 'noopener noreferrer')

  const mobileInternalLink = screen.getByRole('link', { name: 'Model prices' })
  expect(mobileInternalLink).toHaveAttribute('href', '/pricing')
  expect(mobileInternalLink).not.toHaveAttribute('target')
})
