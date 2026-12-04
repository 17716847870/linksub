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
} from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useState } from 'react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

import { WalletCustomButtons } from '@/features/wallet/components/custom-buttons'
import { useStatus } from '@/hooks/use-status'
import { api } from '@/lib/api'

import { SettingsPageProvider } from '../../components/settings-page-context'
import { WalletButtonsSection } from '../wallet-buttons-section'

let initialValue: string
let savedValue: string
let client: QueryClient
const navigation = JSON.stringify([
  {
    id: 'docs',
    name: 'Knowledge base',
    url: 'https://docs.example.com',
    group: 'personal',
  },
])

function Fixture() {
  const [container, setContainer] = useState<HTMLDivElement | null>(null)
  const { status } = useStatus()
  return (
    <>
      <div ref={setContainer} />
      <SettingsPageProvider actionsContainer={container}>
        <WalletButtonsSection value={initialValue} />
      </SettingsPageProvider>
      <WalletCustomButtons value={status?.WalletButtons} />
    </>
  )
}

beforeEach(() => {
  initialValue = '[]'
  savedValue = '[]'
  client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  })
  client.setQueryData(['status'], {
    CustomNavigation: navigation,
    WalletButtons: savedValue,
  })
  vi.spyOn(api, 'get').mockImplementation(async () => ({
    data: {
      success: true,
      data: { CustomNavigation: navigation, WalletButtons: savedValue },
    },
  }))
  vi.spyOn(api, 'put').mockImplementation(async (_url, payload) => {
    savedValue = (payload as { value: string }).value
    return { data: { success: true } }
  })
})

afterEach(() => {
  cleanup()
  client.clear()
  vi.restoreAllMocks()
})

async function renderSettings() {
  const router = createRouter({
    routeTree: createRootRoute({ component: Fixture }),
    history: createMemoryHistory({ initialEntries: ['/'] }),
  })
  render(
    <QueryClientProvider client={client}>
      <RouterProvider router={router} />
    </QueryClientProvider>
  )
  await screen.findByRole('button', { name: 'Add wallet button' })
}

it('saves external and internal buttons and refreshes the wallet display', async () => {
  const user = userEvent.setup()
  await renderSettings()
  expect(screen.getByText('No wallet buttons configured')).toBeVisible()
  await user.click(screen.getByRole('button', { name: 'Add wallet button' }))
  await user.type(screen.getByLabelText('Button text'), 'Buy credits')
  await user.type(screen.getByLabelText('Page URL'), 'https://example.com/buy')
  await user.click(screen.getByRole('button', { name: 'Add wallet button' }))
  await user.type(screen.getAllByLabelText('Button text')[1], 'Help')
  await user.selectOptions(
    screen.getAllByLabelText('Button destination')[1],
    'internal'
  )
  await user.selectOptions(
    screen.getByLabelText('Internal page'),
    '/custom/docs'
  )
  await user.click(screen.getByRole('button', { name: 'Save Changes' }))
  await waitFor(() => expect(api.put).toHaveBeenCalledTimes(1))
  expect((vi.mocked(api.put).mock.calls[0][1] as { key: string }).key).toBe(
    'WalletButtons'
  )
  expect(JSON.parse(savedValue)).toEqual([
    {
      id: expect.any(String),
      name: 'Buy credits',
      target: 'external',
      url: 'https://example.com/buy',
    },
    {
      id: expect.any(String),
      name: 'Help',
      target: 'internal',
      url: '/custom/docs',
    },
  ])
  expect(
    await screen.findByRole('link', { name: 'Buy credits' })
  ).toHaveAttribute('target', '_blank')
  expect(screen.getByRole('link', { name: 'Help' })).toHaveAttribute(
    'href',
    '/custom/docs'
  )
})

it('reorders, renames and removes buttons without changing their identities', async () => {
  initialValue = JSON.stringify([
    { id: 'a', name: 'First', target: 'external', url: 'https://example.com' },
    { id: 'b', name: 'Second', target: 'internal', url: '/profile' },
  ])
  await renderSettings()
  fireEvent.click(screen.getAllByRole('button', { name: 'Move down' })[0])
  fireEvent.change(screen.getAllByLabelText('Button text')[0], {
    target: { value: 'Account' },
  })
  fireEvent.click(screen.getAllByRole('button', { name: 'Delete' })[1])
  fireEvent.click(screen.getByRole('button', { name: 'Save Changes' }))
  await waitFor(() => expect(api.put).toHaveBeenCalledTimes(1))
  expect(JSON.parse(savedValue)).toEqual([
    { id: 'b', name: 'Account', target: 'internal', url: '/profile' },
  ])
})

it('deletes the last button and saves an empty list', async () => {
  initialValue =
    '[{"id":"a","name":"Support","target":"external","url":"https://example.com"}]'
  await renderSettings()
  fireEvent.click(screen.getByRole('button', { name: 'Delete' }))
  expect(screen.getByText('No wallet buttons configured')).toBeVisible()
  fireEvent.click(screen.getByRole('button', { name: 'Save Changes' }))
  await waitFor(() => expect(savedValue).toBe('[]'))
  expect(api.put).toHaveBeenCalledWith('/api/option/', {
    key: 'WalletButtons',
    value: '[]',
  })
})

it('rejects unsafe external URLs before saving', async () => {
  const user = userEvent.setup()
  await renderSettings()
  await user.click(screen.getByRole('button', { name: 'Add wallet button' }))
  await user.type(screen.getByLabelText('Button text'), 'Unsafe')
  fireEvent.change(screen.getByLabelText('Page URL'), {
    target: { value: 'javascript:alert(1)' },
  })
  await user.click(screen.getByRole('button', { name: 'Save Changes' }))
  expect(
    await screen.findByText(
      'Enter an HTTP or HTTPS URL without embedded credentials (up to 2048 characters)'
    )
  ).toBeVisible()
  expect(api.put).not.toHaveBeenCalled()
})

it('keeps unsaved buttons available after a server failure', async () => {
  vi.mocked(api.put).mockResolvedValue({
    data: { success: false, message: 'Save rejected' },
  })
  initialValue =
    '[{"id":"a","name":"Support","target":"external","url":"https://example.com"}]'
  const user = userEvent.setup()
  await renderSettings()
  await user.clear(screen.getByLabelText('Button text'))
  await user.type(screen.getByLabelText('Button text'), 'Contact support')
  await user.click(screen.getByRole('button', { name: 'Save Changes' }))
  await waitFor(() => expect(api.put).toHaveBeenCalledTimes(1))
  await waitFor(() =>
    expect(screen.getByRole('button', { name: 'Save Changes' })).toBeEnabled()
  )
  expect(screen.getByLabelText('Button text')).toHaveValue('Contact support')
})
