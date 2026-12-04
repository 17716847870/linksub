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
  act,
  cleanup,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { api } from '@/lib/api'
import { useAuthStore } from '@/stores/auth-store'
import { useSystemConfigStore } from '@/stores/system-config-store'

import { AdminReferrals } from '../admin'
import type { ReferralOverview } from '../api'
import { Referrals } from '../index'

let overview: ReferralOverview
let client: QueryClient
const originalConfig = useSystemConfigStore.getState().config

beforeEach(() => {
  overview = {
    rate: 5,
    compliance_confirmed: true,
    available_quota: 250000,
    total_quota: 1000000,
    invited_count: 1,
    items: [
      {
        id: 2,
        username: 'invited-user',
        email: '***@example.com',
        created_at: 1794000000,
        rebate_quota: 1000000,
      },
    ],
  }
  useAuthStore.getState().auth.setUser({ id: 1, username: 'inviter', role: 1 })
  useSystemConfigStore.setState({
    config: {
      ...originalConfig,
      currency: {
        ...originalConfig.currency,
        quotaPerUnit: 500000,
        quotaDisplayType: 'USD',
      },
    },
  })
  client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  })
  vi.spyOn(api, 'get').mockImplementation(async (url) => {
    if (url === '/api/user/aff') {
      return { data: { success: true, data: 'MYCODE' } }
    }
    if (url === '/api/user/referrals') {
      return { data: { success: true, data: structuredClone(overview) } }
    }
    throw new Error(`Unexpected GET ${url}`)
  })
})

afterEach(() => {
  cleanup()
  client.clear()
  useAuthStore.getState().auth.reset()
  useSystemConfigStore.setState({ config: originalConfig })
  vi.restoreAllMocks()
})

function renderPage() {
  return render(
    <QueryClientProvider client={client}>
      <Referrals />
    </QueryClientProvider>
  )
}

describe('recharge referral rewards', () => {
  it('displays recharge totals, masked invitees and responsive cards, and copies the invitation link', async () => {
    const user = userEvent.setup()
    const copy = vi.spyOn(navigator.clipboard, 'writeText')
    renderPage()
    const input = await screen.findByRole('textbox', {
      name: 'My invitation code',
    })
    expect(input).toHaveValue('MYCODE')
    expect(screen.getByLabelText('Referral statistics')).toHaveClass(
      'grid-cols-1',
      'sm:grid-cols-2',
      'xl:grid-cols-4'
    )
    expect(screen.getByText('5%')).toBeVisible()
    expect(
      screen.getByRole('table', { name: 'Invited users' })
    ).toHaveTextContent('***@example.com')
    await user.click(
      screen.getByRole('button', { name: 'Copy invitation code' })
    )
    expect(copy).toHaveBeenLastCalledWith('MYCODE')
    await user.click(
      screen.getByRole('button', { name: 'Copy invitation link' })
    )
    expect(copy).toHaveBeenLastCalledWith(
      `${window.location.origin}/sign-up?aff=MYCODE`
    )
    expect(
      screen.getByRole('textbox', { name: 'Invitation link' })
    ).toHaveAttribute('readonly')
  })

  it('confirms and transfers the entire raw quota including amounts below one dollar, then refreshes totals', async () => {
    const user = userEvent.setup()
    const post = vi.spyOn(api, 'post').mockImplementation(async () => {
      overview.available_quota = 0
      return { data: { success: true } }
    })
    renderPage()
    const transfer = await screen.findByRole('button', {
      name: 'Transfer to Balance',
    })
    transfer.focus()
    await user.keyboard('{Enter}')
    const dialog = await screen.findByRole('alertdialog', {
      name: 'Transfer Rewards',
    })
    expect(post).not.toHaveBeenCalled()
    await user.click(within(dialog).getByRole('button', { name: 'Transfer' }))
    await waitFor(() =>
      expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()
    )
    expect(post).toHaveBeenCalledExactlyOnceWith(
      '/api/user/referrals/transfer',
      { quota: 250000 }
    )
    expect(
      await screen.findByText('No rewards available to transfer')
    ).toBeVisible()
    expect(
      screen.getByRole('button', { name: 'Transfer to Balance' })
    ).toBeDisabled()
    expect(screen.getByRole('table')).toHaveTextContent('$2')
  })

  it('does not submit twice while pending and preserves the dialog after a rejected transfer', async () => {
    const user = userEvent.setup()
    let resolvePost!: (value: {
      data: { success: boolean; message: string }
    }) => void
    const post = vi.spyOn(api, 'post').mockImplementation(
      () =>
        new Promise((resolve) => {
          resolvePost = resolve
        })
    )
    renderPage()
    await user.click(
      await screen.findByRole('button', { name: 'Transfer to Balance' })
    )
    const dialog = await screen.findByRole('alertdialog')
    const confirm = within(dialog).getByRole('button', { name: 'Transfer' })
    await user.click(confirm)
    expect(confirm).toBeDisabled()
    await user.click(confirm)
    expect(post).toHaveBeenCalledTimes(1)
    await act(async () =>
      resolvePost({ data: { success: false, message: 'Transfer rejected' } })
    )
    expect(dialog).toBeVisible()
    await waitFor(() => expect(confirm).toBeEnabled())
    await user.click(within(dialog).getByRole('button', { name: 'Cancel' }))
    expect(
      screen.getByRole('button', { name: 'Transfer to Balance' })
    ).toBeEnabled()
  })

  it.each([false, undefined])(
    'disables transfer without confirmed compliance (%s)',
    async (confirmed) => {
      overview.compliance_confirmed = confirmed as boolean
      renderPage()
      expect(
        await screen.findByRole('button', { name: 'Transfer to Balance' })
      ).toBeDisabled()
      expect(
        screen.getByText(
          'Referral reward transfer is disabled until the administrator confirms compliance terms.'
        )
      ).toBeVisible()
    }
  )

  it('shows the empty invitation state and disables transfers when no rewards exist', async () => {
    overview.items = []
    overview.invited_count = 0
    overview.available_quota = 0
    renderPage()
    expect(await screen.findByText('No invited users yet')).toBeVisible()
    expect(
      screen.getByRole('button', { name: 'Transfer to Balance' })
    ).toBeDisabled()
    expect(
      screen.getByRole('button', { name: 'Go to next page' })
    ).toBeDisabled()
  })

  it('paginates invitees using the server and keeps long invitation values in constrained fields', async () => {
    const user = userEvent.setup()
    overview.invited_count = 11
    renderPage()
    const next = await screen.findByRole('button', { name: 'Go to next page' })
    overview.items = [{ ...overview.items[0], id: 3, username: 'second-page' }]
    await user.click(next)
    expect(await screen.findByText('second-page')).toBeVisible()
    expect(api.get).toHaveBeenCalledWith('/api/user/referrals', {
      params: { p: 2, page_size: 10 },
    })
    expect(
      screen.getByRole('textbox', { name: 'Invitation link' })
    ).toHaveClass('min-w-0')
    expect(
      screen.getByRole('button', { name: 'Go to next page' })
    ).toBeDisabled()
  })

  it('shows loading, then a retryable error without exposing transfer actions', async () => {
    const user = userEvent.setup()
    let reject!: (error: Error) => void
    vi.mocked(api.get).mockImplementationOnce(
      () =>
        new Promise((_, fail) => {
          reject = fail
        })
    )
    renderPage()
    expect(screen.getByText('Loading...')).toBeVisible()
    expect(
      screen.queryByRole('button', { name: 'Transfer to Balance' })
    ).not.toBeInTheDocument()
    await act(async () => reject(new Error('Offline')))
    expect(
      await screen.findByText('Failed to load referral rewards')
    ).toBeVisible()
    await user.click(screen.getByRole('button', { name: 'Retry' }))
    expect(
      await screen.findByRole('button', { name: 'Transfer to Balance' })
    ).toBeEnabled()
  })
})

describe('admin referral rebates overview', () => {
  it('displays platform-wide totals, searches inviters, and filters rebate records by source', async () => {
    const user = userEvent.setup()
    useAuthStore.getState().auth.setUser({ id: 1, username: 'admin', role: 10 })
    vi.mocked(api.get).mockImplementation(async (url) => {
      if (url === '/api/user/referrals/summary') {
        return {
          data: {
            success: true,
            data: {
              rate: 5,
              compliance_confirmed: true,
              total_quota: 5000000,
              available_quota: 1500000,
              transferred_quota: 3500000,
              inviter_count: 4,
              invited_count: 12,
              rebate_count: 8,
            },
          },
        }
      }
      if (url === '/api/user/referrals/inviters') {
        return {
          data: {
            success: true,
            data: {
              items: [
                {
                  user_id: 10,
                  username: 'alice',
                  email: 'alice@example.com',
                  invited_count: 5,
                  rebate_count: 4,
                  available_quota: 1000000,
                  transferred_quota: 2000000,
                  total_quota: 3000000,
                },
              ],
              total: 1,
              page: 1,
              page_size: 10,
            },
          },
        }
      }
      if (url === '/api/user/referrals/records') {
        return {
          data: {
            success: true,
            data: {
              items: [
                {
                  id: 101,
                  source: 'admin_adjustment',
                  operator_id: 1,
                  operator_username: 'root-admin',
                  inviter_id: 10,
                  inviter_username: 'alice',
                  invitee_id: 20,
                  invitee_username: 'bob',
                  credited_quota: 2000000,
                  rate: 5,
                  quota: 100000,
                  created_at: 1794000000,
                },
              ],
              total: 1,
              page: 1,
              page_size: 10,
            },
          },
        }
      }
      throw new Error(`Unexpected GET ${url}`)
    })

    render(
      <QueryClientProvider client={client}>
        <AdminReferrals />
      </QueryClientProvider>
    )

    const stats = await screen.findByLabelText('Platform referral statistics')
    expect(within(stats).getByText('$10')).toBeVisible()
    expect(within(stats).getByText('$3')).toBeVisible()
    expect(within(stats).getByText('$7')).toBeVisible()
    expect(within(stats).getByText('Current rate: 5%')).toBeVisible()
    expect(within(stats).getByText('4 inviters · 8 records')).toBeVisible()

    const invitersTable = await screen.findByRole('table', {
      name: 'Rebates by inviter',
    })
    expect(within(invitersTable).getByText('alice (#10)')).toBeVisible()
    expect(within(invitersTable).getByText('alice@example.com')).toBeVisible()

    await user.type(
      screen.getByRole('textbox', { name: 'Search inviters' }),
      'alice'
    )
    await user.click(screen.getByRole('button', { name: 'Search' }))
    await waitFor(() =>
      expect(api.get).toHaveBeenCalledWith('/api/user/referrals/inviters', {
        params: { p: 1, page_size: 10, keyword: 'alice' },
      })
    )

    await user.click(screen.getByRole('tab', { name: 'Rebate records' }))
    const recordsTable = await screen.findByRole('table', {
      name: 'Rebate records',
    })
    expect(within(recordsTable).getByText('Admin adjustment')).toBeVisible()
    expect(within(recordsTable).getByText('root-admin')).toBeVisible()
    expect(within(recordsTable).getByText('bob (#20)')).toBeVisible()

    await user.type(
      screen.getByRole('textbox', { name: 'Search rebate records' }),
      'bob'
    )
    await user.click(screen.getByRole('button', { name: 'Search' }))
    await waitFor(() =>
      expect(api.get).toHaveBeenCalledWith('/api/user/referrals/records', {
        params: { p: 1, page_size: 10, keyword: 'bob' },
      })
    )
  })
})
