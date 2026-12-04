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
import { cleanup, render, renderHook, screen } from '@testing-library/react'
import type { ReactNode } from 'react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

import { useSidebarData } from '@/hooks/use-sidebar-data'
import { api } from '@/lib/api'

import { CustomNavigationPage } from '..'
import { parseCustomNavigation } from '../lib/config'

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
