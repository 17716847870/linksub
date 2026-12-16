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
import { afterEach, describe, expect, it, vi } from 'vitest'

import { api } from '@/lib/api'

import { transformFormDataToPayload, transformUserToFormDefaults } from '../../lib'
import type { User, UserChannelOption } from '../../types'
import { UserGroupChannelBindings } from '../user-group-channel-bindings'
import { UsersMutateDrawer } from '../users-mutate-drawer'
import { UsersProvider } from '../users-provider'

const sampleChannels: UserChannelOption[] = [
  {
    id: 10,
    name: 'OpenAI Primary',
    groups: ['default', 'vip'],
    status: 1,
    type: 1,
    tag: 'upstream-a',
  },
  {
    id: 11,
    name: 'OpenAI Backup',
    groups: ['default'],
    status: 2,
    type: 1,
  },
  {
    id: 20,
    name: 'VIP Claude',
    groups: ['vip'],
    status: 1,
    type: 14,
  },
]

const sampleUser: User = {
  id: 42,
  username: 'alice',
  display_name: 'Alice',
  role: 1,
  status: 1,
  quota: 500000,
  used_quota: 0,
  request_count: 0,
  group: 'default',
  group_channel_bindings: {
    default: 10,
  },
}

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

describe('group channel bindings form transform', () => {
  it('converts between User map and editable rows cleanly and sends empty map on clear', () => {
    const defaults = transformUserToFormDefaults(sampleUser)
    expect(defaults.group_channel_bindings).toEqual([
      { group: 'default', channel_id: 10 },
    ])

    const payload = transformFormDataToPayload(
      {
        ...defaults,
        group_channel_bindings: [
          { group: 'default', channel_id: 10 },
          { group: 'vip', channel_id: 20 },
        ],
      },
      sampleUser.id
    )
    expect(payload.group_channel_bindings).toEqual({ default: 10, vip: 20 })

    const clearedPayload = transformFormDataToPayload(
      { ...defaults, group_channel_bindings: [] },
      sampleUser.id
    )
    expect(clearedPayload.group_channel_bindings).toEqual({})
  })
})

describe('UserGroupChannelBindings', () => {
  it('adds a default-group rule, warns on disabled pinned channel, and removes rules', async () => {
    const onChange = vi.fn()
    const { rerender } = render(
      <UserGroupChannelBindings
        value={[]}
        onChange={onChange}
        groups={['default', 'vip', 'auto']}
        defaultGroup='default'
        channels={sampleChannels}
      />
    )

    expect(
      screen.getByText(
        'No channel pinning rules configured. This user follows normal group routing.'
      )
    ).toBeVisible()

    await userEvent.click(screen.getByRole('button', { name: 'Add Rule' }))
    expect(onChange).toHaveBeenCalledWith([{ group: 'default', channel_id: 0 }])

    rerender(
      <UserGroupChannelBindings
        value={[{ group: 'default', channel_id: 11 }]}
        onChange={onChange}
        groups={['default', 'vip']}
        defaultGroup='default'
        channels={sampleChannels}
      />
    )

    expect(
      screen.getByText('Channel disabled — requests for its models will fail')
    ).toBeVisible()

    await userEvent.click(
      screen.getByRole('button', { name: 'Remove channel rule' })
    )
    expect(onChange).toHaveBeenLastCalledWith([])
  })
})

describe('UsersMutateDrawer group channel pinning integration', () => {
  it('loads existing bindings, blocks saving incomplete rules, and submits cleared rules', async () => {
    vi.spyOn(api, 'get').mockImplementation(async (url) => {
      if (url === '/api/group/') {
        return { data: { success: true, data: ['default', 'vip'] } }
      }
      if (url === '/api/user/channel_options') {
        return { data: { success: true, data: sampleChannels } }
      }
      if (url === '/api/authz/catalog') {
        return { data: { success: true, data: { resources: [], roles: [] } } }
      }
      if (url === '/api/user/42') {
        return { data: { success: true, data: sampleUser } }
      }
      return { data: { success: true, data: [] } }
    })
    const put = vi
      .spyOn(api, 'put')
      .mockResolvedValue({ data: { success: true, message: '' } })

    const client = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    })

    render(
      <QueryClientProvider client={client}>
        <UsersProvider>
          <UsersMutateDrawer
            open
            onOpenChange={vi.fn()}
            currentRow={sampleUser}
          />
        </UsersProvider>
      </QueryClientProvider>
    )

    await screen.findByText('Group Channel Pinning')
    await waitFor(() =>
      expect(
        screen.getByRole('button', { name: 'Remove channel rule' })
      ).toBeVisible()
    )

    // Adding an incomplete rule blocks submission with validation message
    await userEvent.click(screen.getByRole('button', { name: 'Add Rule' }))
    await userEvent.click(screen.getByRole('button', { name: 'Save changes' }))
    expect(
      await screen.findByText(
        'Please select both a group and a channel for each rule.'
      )
    ).toBeVisible()
    expect(put).not.toHaveBeenCalled()

    // Removing both rules submits group_channel_bindings: {} to clear bindings
    const removeButtons = screen.getAllByRole('button', {
      name: 'Remove channel rule',
    })
    await userEvent.click(removeButtons[1])
    await userEvent.click(
      screen.getByRole('button', { name: 'Remove channel rule' })
    )
    await userEvent.click(screen.getByRole('button', { name: 'Save changes' }))

    await waitFor(() =>
      expect(put).toHaveBeenCalledWith(
        '/api/user/',
        expect.objectContaining({
          id: 42,
          group_channel_bindings: {},
        }),
        expect.anything()
      )
    )
  })
})
