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
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { createInstance } from 'i18next'
import { I18nextProvider } from 'react-i18next'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

import { api } from '@/lib/api'

import { aggregateChannelsByTag } from '../../lib'
import type { Channel } from '../../types'
import { BalanceCell } from '../channels-columns'
import { ChannelsProvider } from '../channels-provider'
import { ChannelsTable } from '../channels-table'

const i18n = createInstance()
await i18n.init({
  lng: 'en',
  resources: { en: { translation: {} } },
  initAsync: false,
})
const clients: QueryClient[] = []

function channel(name: string): Channel {
  return {
    id: 3,
    type: 1,
    key: '',
    status: 1,
    name,
    created_time: 0,
    test_time: 0,
    response_time: 0,
    other: '',
    balance: 0,
    balance_updated_time: 0,
    models: 'gpt-4o',
    group: 'vip',
    used_quota: 0,
    other_info: '',
    remark: '',
    max_input_tokens: 0,
    channel_info: {
      is_multi_key: false,
      multi_key_size: 0,
      multi_key_polling_index: 0,
      multi_key_mode: 'random',
    },
    settings: '{}',
  }
}

beforeEach(() => {
  vi.spyOn(window, 'scrollTo').mockImplementation(() => {})
  localStorage.clear()
})

afterEach(() => {
  cleanup()
  localStorage.clear()
  clients.splice(0).forEach((client) => client.clear())
  vi.restoreAllMocks()
})

async function renderChannelsPage(searchGate: () => Promise<void>) {
  const get = vi.spyOn(api, 'get').mockImplementation(async (url) => {
    if (url === '/api/channel/search') {
      await searchGate()
      return {
        data: {
          success: true,
          data: { items: [channel('prod')], total: 1, type_counts: {} },
        },
      }
    }
    return { data: { success: true, data: ['vip'] } }
  })
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  clients.push(client)
  const root = createRootRoute()
  const auth = createRoute({ getParentRoute: () => root, id: '_authenticated' })
  const channelsRoute = createRoute({
    getParentRoute: () => auth,
    path: 'channels/',
    component: () => (
      <ChannelsProvider>
        <ChannelsTable />
      </ChannelsProvider>
    ),
  })
  const initialEntry =
    '/channels/?filter=prod&group=%5B%22vip%22%5D&status=%5B%22enabled%22%5D&model=gpt-4o'
  const router = createRouter({
    routeTree: root.addChildren([auth.addChildren([channelsRoute])]),
    history: createMemoryHistory({ initialEntries: [initialEntry] }),
  })
  await router.load()
  render(
    <I18nextProvider i18n={i18n}>
      <QueryClientProvider client={client}>
        <RouterProvider router={router} />
      </QueryClientProvider>
    </I18nextProvider>
  )
  expect((await screen.findAllByText('prod')).length).toBeGreaterThan(0)
  return get
}

it('refetches the channel list with the current filters and marks Refresh busy while it runs', async () => {
  let gate = Promise.resolve()
  const get = await renderChannelsPage(() => gate)
  const searchCalls = () =>
    get.mock.calls.filter(([url]) => url === '/api/channel/search')
  const refresh = screen.getByRole('button', { name: 'Refresh' })
  expect(searchCalls()).toHaveLength(1)
  expect(refresh).toHaveAttribute('aria-busy', 'false')

  let release!: () => void
  gate = new Promise((resolve) => {
    release = resolve
  })
  refresh.focus()
  await userEvent.setup().keyboard('{Enter}')

  await waitFor(() => expect(searchCalls()).toHaveLength(2))
  expect(searchCalls()[1][1]?.params).toEqual(searchCalls()[0][1]?.params)
  expect(searchCalls()[0][1]?.params).toMatchObject({
    tz_offset: expect.any(Number),
  })
  expect(refresh).toHaveAttribute('aria-busy', 'true')
  release()
  await waitFor(() => expect(refresh).toHaveAttribute('aria-busy', 'false'))
})

it('displays today used quota in BalanceCell and aggregates it for tag rows', () => {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  clients.push(client)

  const chA: Channel = {
    ...channel('ch-a'),
    id: 11,
    tag: 'pool',
    used_quota: 5000000,
    today_used_quota: 1500000,
  }
  const chB: Channel = {
    ...channel('ch-b'),
    id: 12,
    tag: 'pool',
    used_quota: 2000000,
    today_used_quota: 500000,
  }

  const [tagRow] = aggregateChannelsByTag([chA, chB])
  expect(tagRow.used_quota).toBe(7000000)
  expect(tagRow.today_used_quota).toBe(2000000)

  render(
    <I18nextProvider i18n={i18n}>
      <QueryClientProvider client={client}>
        <ChannelsProvider>
          <BalanceCell channel={chA} />
          <BalanceCell channel={tagRow} />
        </ChannelsProvider>
      </QueryClientProvider>
    </I18nextProvider>
  )

  expect(screen.getAllByText('Today')).toHaveLength(2)
  expect(screen.getByText('$3')).toBeInTheDocument()
  expect(screen.getByText('$4')).toBeInTheDocument()
})

it('folds tagged channels into a parent row while keeping untagged channels standalone', () => {
  const chA: Channel = {
    ...channel('upstream-default'),
    id: 21,
    type: 60,
    tag: 'upstream-a',
    base_url: 'https://upstream-a.example',
    group: 'default',
    models: 'gpt-4o,gpt-4o-mini',
    balance: 12.5,
    status: 1,
  }
  const chB: Channel = {
    ...channel('upstream-vip'),
    id: 22,
    type: 60,
    tag: 'upstream-a',
    base_url: 'https://upstream-a.example',
    group: 'vip',
    models: 'claude-sonnet-4,gpt-4o',
    balance: 7.5,
    status: 2,
  }
  const standalone: Channel = {
    ...channel('direct-openai'),
    id: 23,
    type: 1,
    tag: '',
    base_url: 'https://api.openai.com',
    group: 'default',
    models: 'o3-mini',
  }

  const aggregated = aggregateChannelsByTag([chA, chB, standalone])
  expect(aggregated).toHaveLength(2)

  const [tagRow, standaloneRow] = aggregated
  expect('children' in tagRow && tagRow.children).toHaveLength(2)
  if ('children' in tagRow) {
    expect(tagRow.sharedType).toBe(60)
    expect(tagRow.sharedBaseUrl).toBe('https://upstream-a.example')
    expect(tagRow.enabledCount).toBe(1)
    expect(tagRow.balance).toBe(20)
    expect(tagRow.group).toBe('default,vip')
    expect(tagRow.models).toBe('gpt-4o,gpt-4o-mini,claude-sonnet-4')
  }
  expect('children' in standaloneRow).toBe(false)
  expect(standaloneRow.id).toBe(23)
})
