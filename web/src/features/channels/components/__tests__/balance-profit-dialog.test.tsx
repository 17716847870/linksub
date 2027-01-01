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
import { toast } from 'sonner'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { api } from '@/lib/api'

import { aggregateChannelsByTag, computeTagAggregateBalance } from '../../lib'
import type { Channel } from '../../types'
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

function DialogHarness(props: {
  initialRow: Channel
  sameHostRefreshDelayMs?: number
}) {
  const { open, setOpen, setCurrentRow } = useChannels()
  useEffect(() => {
    setCurrentRow(props.initialRow)
    setOpen('balance-query')
  }, [props.initialRow, setCurrentRow, setOpen])

  return (
    <BalanceQueryDialog
      open={open === 'balance-query'}
      onOpenChange={(v) => !v && setOpen(null)}
      sameHostRefreshDelayMs={props.sameHostRefreshDelayMs ?? 0}
    />
  )
}

afterEach(() => {
  cleanup()
  clients.splice(0).forEach((client) => client.clear())
  vi.restoreAllMocks()
})

describe('BalanceQueryDialog and tag balance aggregation', () => {
  it('refreshes single channel balance without showing profit cards on channels page', async () => {
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    })
    clients.push(client)

    const nowSec = Math.floor(Date.now() / 1000)
    const getSpy = vi.spyOn(api, 'get').mockResolvedValue({
      data: {
        success: true,
        balance: 85,
        used_quota: 60_000_000,
        today_used_quota: 15_000_000,
        upstream_used: 75,
        upstream_today_used: 18,
        upstream_usage_synced: true,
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
      name: /Query Balance/i,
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

    expect(await screen.findByText('$85')).toBeInTheDocument()
    expect(screen.queryByText('Upstream Spent')).not.toBeInTheDocument()
    expect(screen.queryByText('Site Sold')).not.toBeInTheDocument()
  })

  it('refreshes multi-group sub-channel balances, deduplicates shared wallet, and warns when upstream spend is omitted', async () => {
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    })
    clients.push(client)

    const nowSec = Math.floor(Date.now() / 1000)
    const childA = makeChannel({
      id: 201,
      name: 'group-a',
      tag: 'upstream-pool',
      base_url: 'https://z.tasksetly.com',
    })
    const childB = makeChannel({
      id: 202,
      name: 'group-b',
      tag: 'upstream-pool',
      base_url: 'https://z.tasksetly.com',
    })
    const [tagRow] = aggregateChannelsByTag([childA, childB])

    const warnSpy = vi.spyOn(toast, 'warning').mockImplementation(() => '')
    const successSpy = vi.spyOn(toast, 'success').mockImplementation(() => '')

    vi.spyOn(api, 'get').mockImplementation(async (url) => {
      if (url === '/api/channel/update_balance/201') {
        return {
          data: {
            success: true,
            balance: 213.94,
            upstream_usage_synced: true,
            upstream_used_updated_time: nowSec,
          },
        } as never
      }
      return {
        data: {
          success: true,
          balance: 213.93,
          upstream_usage_synced: false,
        },
      } as never
    })

    render(
      <I18nextProvider i18n={i18n}>
        <QueryClientProvider client={client}>
          <ChannelsProvider>
            <DialogHarness initialRow={tagRow} sameHostRefreshDelayMs={0} />
          </ChannelsProvider>
        </QueryClientProvider>
      </I18nextProvider>
    )

    expect(await screen.findByText('Sub-channel Breakdown')).toBeInTheDocument()
    await userEvent
      .setup()
      .click(screen.getByRole('button', { name: /Refresh All Sub-channels/i }))

    // Shared Sub2API account wallet balance must NOT be multiplied by sub-channel count ($213.93, not $427.87)
    expect(
      (await screen.findAllByText('$213.93')).length
    ).toBeGreaterThanOrEqual(1)
    expect(screen.queryByText('$427.87')).not.toBeInTheDocument()
    await waitFor(() => {
      expect(warnSpy).toHaveBeenCalled()
    })
    expect(successSpy).not.toHaveBeenCalled()
  })

  it('deduplicates shared upstream wallet balances while summing independent accounts', () => {
    // Sub2API same base_url with stale & fresh children -> picks latest updated balance
    expect(
      computeTagAggregateBalance([
        makeChannel({
          id: 1,
          type: 59,
          base_url: 'https://z.tasksetly.com',
          balance: 280,
          balance_updated_time: 1000,
        }),
        makeChannel({
          id: 2,
          type: 59,
          base_url: 'https://z.tasksetly.com',
          balance: 213.93,
          balance_updated_time: 2000,
        }),
        makeChannel({
          id: 3,
          type: 59,
          base_url: 'https://z.tasksetly.com',
          balance: 0,
          balance_updated_time: 0,
        }),
      ])
    ).toBe(213.93)

    // New API same base_url with shared unlimited-quota account balance -> deduplicated
    expect(
      computeTagAggregateBalance([
        makeChannel({
          id: 4,
          type: 60,
          base_url: 'https://relay.example.com',
          balance: 120,
          balance_updated_time: 1000,
        }),
        makeChannel({
          id: 5,
          type: 60,
          base_url: 'https://relay.example.com',
          balance: 119.95,
          balance_updated_time: 1005,
        }),
      ])
    ).toBe(119.95)

    // Distinct per-key budgets on New API -> summed
    expect(
      computeTagAggregateBalance([
        makeChannel({
          id: 6,
          type: 60,
          base_url: 'https://relay.example.com',
          balance: 12.5,
          balance_updated_time: 1000,
        }),
        makeChannel({
          id: 7,
          type: 60,
          base_url: 'https://relay.example.com',
          balance: 7.5,
          balance_updated_time: 1000,
        }),
      ])
    ).toBe(20)

    // Different base_urls -> summed even if amounts match
    expect(
      computeTagAggregateBalance([
        makeChannel({
          id: 8,
          type: 59,
          base_url: 'https://a.example.com',
          balance: 100,
          balance_updated_time: 1000,
        }),
        makeChannel({
          id: 9,
          type: 59,
          base_url: 'https://b.example.com',
          balance: 100,
          balance_updated_time: 1000,
        }),
      ])
    ).toBe(200)

    // Mixed hosts in one tag: 5 Sub2API children on z.tasksetly.com deduplicated
    // to their latest shared wallet balance while adding distinct host balance
    expect(
      computeTagAggregateBalance([
        makeChannel({
          id: 159,
          type: 59,
          base_url: 'https://z.tasksetly.com',
          balance: 646.88,
          balance_updated_time: 2000,
        }),
        makeChannel({
          id: 160,
          type: 59,
          base_url: 'https://z.tasksetly.com',
          balance: 646.88,
          balance_updated_time: 1999,
        }),
        makeChannel({
          id: 167,
          type: 59,
          status: 2,
          base_url: 'https://z.tasksetly.com',
          balance: 538.93,
          balance_updated_time: 1000,
        }),
        makeChannel({
          id: 168,
          type: 59,
          base_url: 'https://z.tasksetly.com',
          balance: 646.88,
          balance_updated_time: 2000,
        }),
        makeChannel({
          id: 174,
          type: 59,
          base_url: 'https://z.tasksetly.com',
          balance: 646.88,
          balance_updated_time: 1997,
        }),
        makeChannel({
          id: 211,
          type: 59,
          base_url: 'https://api.yanyuapi.com',
          balance: -0.003,
          balance_updated_time: 1999,
        }),
      ])
    ).toBeCloseTo(646.88)

    // Mixed hosts where second host also has positive balance -> deduplicate per host then sum
    expect(
      computeTagAggregateBalance([
        makeChannel({
          id: 301,
          type: 59,
          base_url: 'https://z.tasksetly.com',
          balance: 646.88,
          balance_updated_time: 2000,
        }),
        makeChannel({
          id: 302,
          type: 59,
          base_url: 'https://z.tasksetly.com',
          balance: 646.88,
          balance_updated_time: 1999,
        }),
        makeChannel({
          id: 303,
          type: 59,
          base_url: 'https://api.yanyuapi.com',
          balance: 100,
          balance_updated_time: 2000,
        }),
      ])
    ).toBeCloseTo(746.88)
  })
})
