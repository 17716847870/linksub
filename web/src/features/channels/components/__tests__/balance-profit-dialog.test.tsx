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
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { createInstance } from 'i18next'
import { useEffect } from 'react'
import { I18nextProvider } from 'react-i18next'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { api } from '@/lib/api'

import { aggregateChannelsByTag } from '../../lib'
import type { Channel } from '../../types'
import { BalanceCell } from '../channels-columns'
import { ChannelsProvider, useChannels } from '../channels-provider'
import { BalanceQueryDialog } from '../dialogs/balance-query-dialog'

const i18n = createInstance()
await i18n.init({
  lng: 'en',
  resources: { en: { translation: {} } },
  initAsync: false,
})

const clients: QueryClient[] = []

function makeChannel(overrides: Partial<Channel> = {}): Channel {
  return {
    id: 170,
    type: 59,
    key: '',
    status: 1,
    name: 'gpt-6.3-007',
    created_time: 0,
    test_time: 0,
    response_time: 0,
    other: '',
    balance: 20,
    balance_updated_time: 0,
    models: 'gpt-4o',
    group: 'default',
    used_quota: 50_000_000, // $100
    today_used_quota: 10_000_000, // $20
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
    ...overrides,
  }
}

function DialogHarness(props: { initialRow: Channel }) {
  const { open, setOpen, setCurrentRow } = useChannels()
  useEffect(() => {
    setCurrentRow(props.initialRow)
    setOpen('balance-query')
  }, [props.initialRow, setCurrentRow, setOpen])

  return (
    <BalanceQueryDialog
      open={open === 'balance-query'}
      onOpenChange={(v) => !v && setOpen(null)}
    />
  )
}

afterEach(() => {
  cleanup()
  clients.splice(0).forEach((client) => client.clear())
  vi.restoreAllMocks()
})

describe('BalanceCell and BalanceQueryDialog profit display', () => {
  it('renders inline today and history profit in BalanceCell and opens dialog on click', async () => {
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    })
    clients.push(client)

    const nowSec = Math.floor(Date.now() / 1000)
    const ch = makeChannel({
      used_quota: 50_000_000, // $100
      today_used_quota: 10_000_000, // $20
      upstream_used: 60,
      upstream_today_used: 12,
      upstream_used_updated_time: nowSec,
    })

    function CellWithDialog() {
      const { open, setOpen } = useChannels()
      return (
        <>
          <BalanceCell channel={ch} />
          <BalanceQueryDialog
            open={open === 'balance-query'}
            onOpenChange={(v) => !v && setOpen(null)}
          />
        </>
      )
    }

    render(
      <I18nextProvider i18n={i18n}>
        <QueryClientProvider client={client}>
          <ChannelsProvider>
            <CellWithDialog />
          </ChannelsProvider>
        </QueryClientProvider>
      </I18nextProvider>
    )

    expect(screen.getByText('+$8')).toBeInTheDocument()
    expect(screen.getByText('+$40')).toBeInTheDocument()
    expect(screen.getByText('$60')).toBeInTheDocument()

    await userEvent
      .setup()
      .click(screen.getByRole('button', { name: /Upstream/i }))

    expect(await screen.findByText('Balance & Profit')).toBeInTheDocument()
    expect(screen.getAllByText('Site Sold')).toHaveLength(2)
    expect(screen.getAllByText('Upstream Spent')).toHaveLength(2)
  })

  it('refreshes single channel upstream spend and updates today and history profit in dialog', async () => {
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    })
    clients.push(client)

    const nowSec = Math.floor(Date.now() / 1000)
    const getSpy = vi.spyOn(api, 'get').mockResolvedValue({
      data: {
        success: true,
        balance: 85,
        used_quota: 60_000_000, // $120
        today_used_quota: 15_000_000, // $30
        upstream_used: 75,
        upstream_today_used: 18,
        upstream_used_updated_time: nowSec,
      },
    } as never)

    render(
      <I18nextProvider i18n={i18n}>
        <QueryClientProvider client={client}>
          <ChannelsProvider>
            <DialogHarness initialRow={makeChannel()} />
          </ChannelsProvider>
        </QueryClientProvider>
      </I18nextProvider>
    )

    const refreshBtn = await screen.findByRole('button', {
      name: /Refresh Balance & Spend/i,
    })
    await userEvent.setup().click(refreshBtn)

    await waitFor(() => {
      expect(getSpy).toHaveBeenCalledWith(
        '/api/channel/update_balance/170',
        expect.objectContaining({
          params: expect.objectContaining({ tz_offset: expect.any(Number) }),
        })
      )
    })

    expect(await screen.findByText('+$12')).toBeInTheDocument()
    expect(screen.getByText('+$45')).toBeInTheDocument()
    expect(screen.getByText('$85')).toBeInTheDocument()
  })

  it('aggregates and refreshes sub-channels when opened on a multi-group tag row', async () => {
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    })
    clients.push(client)

    const nowSec = Math.floor(Date.now() / 1000)
    const childA = makeChannel({
      id: 201,
      name: 'group-a',
      tag: 'upstream-pool',
      used_quota: 20_000_000, // $40
      today_used_quota: 5_000_000, // $10
    })
    const childB = makeChannel({
      id: 202,
      name: 'group-b',
      tag: 'upstream-pool',
      used_quota: 30_000_000, // $60
      today_used_quota: 10_000_000, // $20
    })
    const [tagRow] = aggregateChannelsByTag([childA, childB])

    vi.spyOn(api, 'get').mockImplementation(async (url) => {
      if (url === '/api/channel/update_balance/201') {
        return {
          data: {
            success: true,
            balance: 42,
            used_quota: 20_000_000,
            today_used_quota: 5_000_000,
            upstream_used: 25,
            upstream_today_used: 6,
            upstream_used_updated_time: nowSec,
          },
        } as never
      }
      return {
        data: {
          success: true,
          balance: 63,
          used_quota: 30_000_000,
          today_used_quota: 10_000_000,
          upstream_used: 35,
          upstream_today_used: 12,
          upstream_used_updated_time: nowSec,
        },
      } as never
    })

    render(
      <I18nextProvider i18n={i18n}>
        <QueryClientProvider client={client}>
          <ChannelsProvider>
            <DialogHarness initialRow={tagRow} />
          </ChannelsProvider>
        </QueryClientProvider>
      </I18nextProvider>
    )

    expect(await screen.findByText('Sub-channel Breakdown')).toBeInTheDocument()
    await userEvent
      .setup()
      .click(screen.getByRole('button', { name: /Refresh All Sub-channels/i }))

    // Aggregated today profit: ($10 + $20) - ($6 + $12) = +$12
    // Aggregated history profit: ($40 + $60) - ($25 + $35) = +$40
    // Aggregated balance: $42 + $63 = $105
    expect(await screen.findByText('+$12')).toBeInTheDocument()
    expect(screen.getByText('+$40')).toBeInTheDocument()
    expect(screen.getByText('$105')).toBeInTheDocument()
  })
})
