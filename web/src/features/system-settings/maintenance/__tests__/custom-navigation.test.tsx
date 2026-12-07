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

import { api } from '@/lib/api'

import { SettingsPageProvider } from '../../components/settings-page-context'
import { CustomNavigationSection } from '../custom-navigation-section'

let client: QueryClient
let initialValue: string
function Fixture() {
  const [container, setContainer] = useState<HTMLDivElement | null>(null)
  return (
    <>
      <div ref={setContainer} />
      <SettingsPageProvider actionsContainer={container}>
        <CustomNavigationSection value={initialValue} />
      </SettingsPageProvider>
    </>
  )
}
beforeEach(() => {
  initialValue = '[]'
  client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  })
  vi.spyOn(api, 'put').mockResolvedValue({ data: { success: true } })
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
  await screen.findByRole('button', { name: 'Add navigation' })
}

it('adds a named page, saves a stable ID and refreshes status', async () => {
  const user = userEvent.setup()
  client.setQueryData(['status'], {})
  await renderSettings()
  expect(
    screen.getByText('No custom navigation configured')
  ).toBeInTheDocument()
  await user.click(screen.getByRole('button', { name: 'Add navigation' }))
  await user.type(screen.getByLabelText('Navigation name'), 'Knowledge base')
  await user.type(
    screen.getByLabelText('Page URL'),
    'https://docs.example.com/help'
  )
  expect(screen.getByRole('button', { name: 'Move up' })).toBeDisabled()
  expect(screen.getByRole('button', { name: 'Move down' })).toBeDisabled()
  await user.click(screen.getByRole('button', { name: 'Save Changes' }))
  await waitFor(() => expect(api.put).toHaveBeenCalledTimes(1))
  const payload = vi.mocked(api.put).mock.calls[0][1] as {
    key: string
    value: string
  }
  expect(payload.key).toBe('CustomNavigation')
  expect(JSON.parse(payload.value)).toEqual([
    {
      id: expect.stringMatching(/^[a-zA-Z0-9_-]+$/),
      name: 'Knowledge base',
      group: 'general',
      target: 'external',
      url: 'https://docs.example.com/help',
    },
  ])
  await waitFor(() =>
    expect(screen.getByRole('button', { name: 'Save Changes' })).toBeDisabled()
  )
  expect(client.getQueryState(['status'])?.isInvalidated).toBe(true)
})

it('reorders and renames pages while retaining their IDs', async () => {
  initialValue = JSON.stringify([
    { id: 'docs', name: 'Docs', url: 'https://docs.example.com' },
    { id: 'status', name: 'Status', url: 'https://status.example.com' },
  ])
  await renderSettings()
  fireEvent.click(screen.getAllByRole('button', { name: 'Move down' })[0])
  fireEvent.change(screen.getAllByLabelText('Navigation name')[0], {
    target: { value: 'Service status' },
  })
  fireEvent.click(screen.getByRole('button', { name: 'Save Changes' }))
  await waitFor(() =>
    expect(api.put).toHaveBeenCalledWith('/api/option/', {
      key: 'CustomNavigation',
      value: JSON.stringify([
        {
          id: 'status',
          name: 'Service status',
          url: 'https://status.example.com',
        },
        { id: 'docs', name: 'Docs', url: 'https://docs.example.com' },
      ]),
    })
  )
})

it('deletes the final page and persists an empty list', async () => {
  initialValue =
    '[{"id":"docs","name":"Docs","url":"https://docs.example.com"}]'
  await renderSettings()
  fireEvent.click(screen.getByRole('button', { name: 'Delete' }))
  expect(
    screen.getByText('No custom navigation configured')
  ).toBeInTheDocument()
  fireEvent.click(screen.getByRole('button', { name: 'Save Changes' }))
  await waitFor(() =>
    expect(api.put).toHaveBeenCalledWith('/api/option/', {
      key: 'CustomNavigation',
      value: '[]',
    })
  )
})

it.each([
  'javascript:alert(1)',
  '//example.com',
  'https://user:secret@example.com',
  `https://example.com/${'a'.repeat(2048)}`,
])('rejects unsafe or oversized URL %s', async (url) => {
  initialValue =
    '[{"id":"docs","name":"Docs","url":"https://docs.example.com"}]'
  await renderSettings()
  fireEvent.change(screen.getByLabelText('Page URL'), {
    target: { value: url },
  })
  fireEvent.click(screen.getByRole('button', { name: 'Save Changes' }))
  await waitFor(() =>
    expect(screen.getByLabelText('Page URL')).toHaveAttribute(
      'aria-invalid',
      'true'
    )
  )
  expect(api.put).not.toHaveBeenCalled()
})

it('keeps edits after a rejected save and can reset them', async () => {
  vi.mocked(api.put).mockResolvedValue({
    data: { success: false, message: 'Rejected' },
  })
  initialValue =
    '[{"id":"docs","name":"Docs","url":"https://docs.example.com"}]'
  await renderSettings()
  fireEvent.change(screen.getByLabelText('Navigation name'), {
    target: { value: 'Help' },
  })
  fireEvent.click(screen.getByRole('button', { name: 'Save Changes' }))
  await waitFor(() => expect(api.put).toHaveBeenCalledTimes(1))
  await waitFor(() =>
    expect(screen.getByRole('button', { name: 'Save Changes' })).toBeEnabled()
  )
  expect(screen.getByLabelText('Navigation name')).toHaveValue('Help')
  fireEvent.click(screen.getByRole('button', { name: 'Reset' }))
  expect(screen.getByLabelText('Navigation name')).toHaveValue('Docs')
})

it.each(['   ', 'a'.repeat(81)])(
  'rejects a blank or oversized navigation name',
  async (name) => {
    initialValue =
      '[{"id":"docs","name":"Docs","url":"https://docs.example.com"}]'
    await renderSettings()
    fireEvent.change(screen.getByLabelText('Navigation name'), {
      target: { value: name },
    })
    fireEvent.click(screen.getByRole('button', { name: 'Save Changes' }))
    await waitFor(() =>
      expect(screen.getByLabelText('Navigation name')).toHaveAttribute(
        'aria-invalid',
        'true'
      )
    )
    expect(api.put).not.toHaveBeenCalled()
  }
)

it('disables adding entries at the configured limit', async () => {
  initialValue = JSON.stringify(
    Array.from({ length: 50 }, (_, index) => ({
      id: `page-${index}`,
      name: `Page ${index}`,
      url: 'https://example.com',
    }))
  )
  await renderSettings()
  expect(screen.getByRole('button', { name: 'Add navigation' })).toBeDisabled()
  fireEvent.click(screen.getAllByRole('button', { name: 'Delete' })[0])
  expect(screen.getByRole('button', { name: 'Add navigation' })).toBeEnabled()
})

it('saves a changed navigation group while preserving its ID and URL', async () => {
  initialValue =
    '[{"id":"docs","name":"Docs","url":"https://docs.example.com"}]'
  await renderSettings()
  const user = userEvent.setup()
  const group = screen.getByRole('combobox', { name: 'Navigation group' })
  expect(group).toHaveValue('general')
  await user.selectOptions(group, 'personal')
  await user.click(screen.getByRole('button', { name: 'Save Changes' }))
  await waitFor(() => expect(api.put).toHaveBeenCalledTimes(1))
  const payload = vi.mocked(api.put).mock.calls[0][1] as { value: string }
  expect(JSON.parse(payload.value)).toEqual([
    {
      id: 'docs',
      name: 'Docs',
      url: 'https://docs.example.com',
      group: 'personal',
    },
  ])
})

it('adds an internal page from preset options and supports custom in-site paths', async () => {
  const user = userEvent.setup()
  await renderSettings()

  await user.click(screen.getByRole('button', { name: 'Add navigation' }))
  await user.selectOptions(
    screen.getByRole('combobox', { name: 'Navigation destination' }),
    'internal'
  )
  await user.type(screen.getByLabelText('Navigation name'), 'Model prices')
  await user.click(screen.getByLabelText('Internal page path'))
  await user.click(
    screen.getByRole('option', { name: 'Model Square (/pricing)' })
  )

  await user.click(screen.getByRole('button', { name: 'Add navigation' }))
  await user.selectOptions(
    screen.getAllByRole('combobox', { name: 'Navigation destination' })[1],
    'internal'
  )
  await user.type(screen.getAllByLabelText('Navigation name')[1], 'Redeem')
  await user.type(
    screen.getAllByLabelText('Internal page path')[1],
    '/wallet?tab=redeem'
  )

  await user.click(screen.getByRole('button', { name: 'Save Changes' }))
  await waitFor(() => expect(api.put).toHaveBeenCalledTimes(1))
  const payload = vi.mocked(api.put).mock.calls[0][1] as { value: string }
  expect(JSON.parse(payload.value)).toEqual([
    {
      id: expect.stringMatching(/^[a-zA-Z0-9_-]+$/),
      name: 'Model prices',
      group: 'general',
      target: 'internal',
      url: '/pricing',
    },
    {
      id: expect.stringMatching(/^[a-zA-Z0-9_-]+$/),
      name: 'Redeem',
      group: 'general',
      target: 'internal',
      url: '/wallet?tab=redeem',
    },
  ])
})

it.each(['https://example.com', '//example.com', 'javascript:alert(1)', ''])(
  'rejects invalid internal page path %s',
  async (invalidPath) => {
    const user = userEvent.setup()
    await renderSettings()
    await user.click(screen.getByRole('button', { name: 'Add navigation' }))
    await user.selectOptions(
      screen.getByRole('combobox', { name: 'Navigation destination' }),
      'internal'
    )
    await user.type(screen.getByLabelText('Navigation name'), 'Bad internal')
    if (invalidPath) {
      fireEvent.change(screen.getByLabelText('Internal page path'), {
        target: { value: invalidPath },
      })
    }
    await user.click(screen.getByRole('button', { name: 'Save Changes' }))
    await waitFor(() =>
      expect(screen.getByLabelText('Internal page path')).toHaveAttribute(
        'aria-invalid',
        'true'
      )
    )
    expect(api.put).not.toHaveBeenCalled()
  }
)
