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
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  RouterProvider,
} from '@tanstack/react-router'
import { cleanup, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it } from 'vitest'

import { WalletCustomButtons } from '../../components/custom-buttons'
import {
  createWalletButtonsSchema,
  parseWalletButtons,
} from '../custom-buttons'

afterEach(cleanup)

async function renderButtons(value: string) {
  const root = createRootRoute()
  const wallet = createRoute({
    getParentRoute: () => root,
    path: '/wallet',
    component: () => <WalletCustomButtons value={value} />,
  })
  const custom = createRoute({
    getParentRoute: () => root,
    path: '/custom/docs',
    component: () => <h1>Custom page content</h1>,
  })
  const router = createRouter({
    routeTree: root.addChildren([wallet, custom]),
    history: createMemoryHistory({ initialEntries: ['/wallet'] }),
  })
  await router.load()
  render(<RouterProvider router={router} />)
  return router
}

it('renders ordered external buttons in new tabs and navigates internal buttons within the site', async () => {
  const user = userEvent.setup()
  const router = await renderButtons(
    JSON.stringify([
      {
        id: 'support',
        name: 'Support',
        target: 'external',
        url: 'https://example.com/support',
      },
      { id: 'docs', name: 'Docs', target: 'internal', url: '/custom/docs' },
    ])
  )
  expect(
    (await screen.findAllByRole('link')).map((link) => link.textContent)
  ).toEqual(['Support', 'Docs'])
  const external = screen.getByRole('link', { name: 'Support' })
  expect(external).toHaveAttribute('href', 'https://example.com/support')
  expect(external).toHaveAttribute('target', '_blank')
  expect(external).toHaveAttribute('rel', 'noopener noreferrer')
  expect(
    screen.getByRole('navigation', { name: 'Wallet buttons' })
  ).toHaveClass('flex-wrap')
  const internal = screen.getByRole('link', { name: 'Docs' })
  expect(internal).not.toHaveAttribute('target')
  internal.focus()
  await user.keyboard('{Enter}')
  expect(
    await screen.findByRole('heading', { name: 'Custom page content' })
  ).toBeVisible()
  expect(router.state.location.pathname).toBe('/custom/docs')
})

it('keeps long button text wrapping and renders admin copy as plain text', async () => {
  const name = `<img src=x> ${'A'.repeat(60)}`
  await renderButtons(
    JSON.stringify([
      { id: 'text', name, target: 'external', url: 'https://example.com' },
    ])
  )
  const link = await screen.findByRole('link', { name })
  expect(link).toHaveClass(
    'whitespace-normal',
    'max-w-full',
    '[overflow-wrap:anywhere]'
  )
  expect(link.querySelector('img')).toBeNull()
})

it.each(['[]', 'null', '{', '{}'])(
  'hides the button row for empty or malformed configuration %s',
  async (value) => {
    await renderButtons(value)
    expect(screen.queryByRole('navigation')).not.toBeInTheDocument()
  }
)

describe('wallet button parsing', () => {
  it.each([
    ['external', 'javascript:alert(1)'],
    ['external', 'https://user:pass@example.com'],
    ['external', '/profile'],
    ['internal', '//example.com'],
    ['internal', '/\\example.com'],
    ['internal', '/path\u0000'],
    ['internal', 'https://example.com'],
    ['internal', '/path\nnext'],
    ['popup', '/profile'],
  ])('rejects unsafe or mismatched destinations %s %s', (target, url) => {
    const entry = { id: 'test', name: 'Test', target, url }
    expect(parseWalletButtons(JSON.stringify([entry]))).toEqual([])
    expect(
      createWalletButtonsSchema((key) => key).safeParse({ entries: [entry] })
        .success
    ).toBe(false)
  })

  it('retains the first valid ID and rejects oversized lists', () => {
    const entry = {
      id: 'same',
      name: 'First',
      target: 'internal',
      url: '/profile',
    }
    expect(
      parseWalletButtons(
        JSON.stringify([entry, { ...entry, name: 'Duplicate' }])
      )
    ).toEqual([entry])
    expect(
      parseWalletButtons(
        JSON.stringify(
          Array.from({ length: 21 }, (_, id) => ({ ...entry, id: String(id) }))
        )
      )
    ).toEqual([])
  })
})
