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
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

import { api } from '@/lib/api'
import { useAuthStore } from '@/stores/auth-store'

import { ChannelsProvider } from '../channels-provider'
import { ChannelGroupDrawer } from '../drawers/channel-group-drawer'

function renderDrawer(props: { mode: 'create' | 'edit'; tag: string | null }) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  const onOpenChange = vi.fn()
  const utils = render(
    <QueryClientProvider client={client}>
      <ChannelsProvider>
        <ChannelGroupDrawer
          open
          onOpenChange={onOpenChange}
          mode={props.mode}
          tag={props.tag}
        />
      </ChannelsProvider>
    </QueryClientProvider>
  )
  return { ...utils, onOpenChange, client }
}

beforeEach(() => {
  localStorage.clear()
  useAuthStore.setState({
    auth: {
      ...useAuthStore.getState().auth,
      user: {
        id: 1,
        username: 'root',
        display_name: 'Root',
        role: 100,
        status: 1,
        quota: 0,
        used_quota: 0,
        request_count: 0,
        group: 'default',
        permissions: {
          admin_permissions: {
            channel: {
              read: true,
              write: true,
              sensitive_write: true,
              operate: true,
            },
          },
        },
      },
    },
  })
})

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  localStorage.clear()
})

it('creates a multi-group upstream channel with shared base URL and per-group fetched models without group ratio inputs', async () => {
  vi.spyOn(api, 'get').mockImplementation(async (url) => {
    if (url === '/api/group/') {
      return { data: { success: true, data: ['default', 'vip'] } }
    }
    if (url === '/api/channel/models') {
      return {
        data: {
          success: true,
          data: [{ id: 'gpt-4o' }, { id: 'claude-sonnet-4' }],
        },
      }
    }
    if (url === '/api/channel/default_base_urls') {
      return { data: { success: true, data: { 1: 'https://api.openai.com' } } }
    }
    return { data: { success: true, data: [] } }
  })

  const postSpy = vi.spyOn(api, 'post').mockImplementation(async (url) => {
    if (url === '/api/channel/fetch_models') {
      return {
        data: { success: true, data: ['gpt-4o', 'gpt-4o-mini'] },
      }
    }
    if (url === '/api/channel/group') {
      return {
        data: {
          success: true,
          data: {
            tag: 'upstream-a',
            ids: [101],
            created: 1,
            updated: 0,
            deleted: 0,
          },
        },
      }
    }
    throw new Error(`Unexpected POST ${url}`)
  })

  const { onOpenChange } = renderDrawer({ mode: 'create', tag: null })

  const tagInput = await screen.findByLabelText('Upstream Name (Tag)')
  await userEvent.type(tagInput, 'upstream-a')

  // Switch provider via the searchable ChannelProviderPicker and verify human-readable label (not raw type number).
  const providerTrigger = screen.getByLabelText('Channel Type')
  expect(providerTrigger).toHaveTextContent('OpenAI')
  await userEvent.click(providerTrigger)
  const providerSearch = await screen.findByPlaceholderText(
    'Search providers, plugins, or type numbers'
  )
  await userEvent.type(providerSearch, 'Sub2API')
  await userEvent.click(await screen.findByText('Sub2API'))
  expect(screen.getByLabelText('Channel Type')).toHaveTextContent('Sub2API')
  expect(screen.getByLabelText('Channel Type')).not.toHaveTextContent('59')

  expect(screen.queryByLabelText('Ratio for default')).not.toBeInTheDocument()

  const baseUrlInput = screen.getByLabelText('Base URL')
  await userEvent.clear(baseUrlInput)
  await userEvent.type(baseUrlInput, 'https://upstream-a.example')

  const keyInput = screen.getByPlaceholderText(
    'Enter API key (supports multiple keys, one per line)'
  )
  await userEvent.type(keyInput, 'sk-upstream-default-key')

  await userEvent.click(screen.getByRole('button', { name: 'Fetch Models' }))
  await waitFor(() =>
    expect(postSpy).toHaveBeenCalledWith(
      '/api/channel/fetch_models',
      expect.objectContaining({
        type: 59,
        base_url: 'https://upstream-a.example',
        key: 'sk-upstream-default-key',
      }),
      expect.anything()
    )
  )

  await userEvent.click(
    screen.getByRole('button', { name: 'Create Multi-Group Channel' })
  )

  await waitFor(() =>
    expect(postSpy).toHaveBeenCalledWith(
      '/api/channel/group',
      expect.objectContaining({
        tag: 'upstream-a',
        shared: expect.objectContaining({
          type: 59,
          base_url: 'https://upstream-a.example',
          auto_ban: 0,
        }),
        items: [
          expect.objectContaining({
            group: 'default',
            key: 'sk-upstream-default-key',
            models: 'gpt-4o,gpt-4o-mini',
          }),
        ],
      }),
      expect.anything()
    )
  )
  expect(onOpenChange).toHaveBeenCalledWith(false)
})

it('edits an existing multi-group channel, preserves blank keys, and sends explicit delete_ids', async () => {
  vi.spyOn(api, 'get').mockImplementation(async (url) => {
    if (url === '/api/channel/group') {
      return {
        data: {
          success: true,
          data: {
            tag: 'upstream-a',
            shared_consistent: true,
            shared: {
              type: 60,
              base_url: 'https://old.example',
              auto_ban: 1,
            },
            items: [
              {
                id: 11,
                type: 60,
                key: '',
                status: 1,
                name: 'Upstream Default',
                created_time: 0,
                test_time: 0,
                response_time: 120,
                base_url: 'https://old.example',
                other: '',
                balance: 10,
                balance_updated_time: 0,
                models: 'gpt-4o',
                group: 'default',
                used_quota: 500000,
                today_used_quota: 100000,
                priority: 10,
                weight: 5,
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
              },
              {
                id: 12,
                type: 60,
                key: '',
                status: 1,
                name: 'Upstream VIP',
                created_time: 0,
                test_time: 0,
                response_time: 90,
                base_url: 'https://old.example',
                other: '',
                balance: 5,
                balance_updated_time: 0,
                models: 'claude-sonnet-4',
                group: 'vip',
                used_quota: 0,
                today_used_quota: 0,
                priority: 20,
                weight: 8,
                other_info: '',
                remark: '',
                max_input_tokens: 0,
                channel_info: {
                  is_multi_key: true,
                  multi_key_size: 2,
                  multi_key_polling_index: 0,
                  multi_key_mode: 'polling',
                },
                settings: '{}',
              },
            ],
          },
        },
      }
    }
    if (url === '/api/group/') {
      return { data: { success: true, data: ['default', 'vip'] } }
    }
    if (url === '/api/channel/models') {
      return {
        data: {
          success: true,
          data: [{ id: 'gpt-4o' }, { id: 'claude-sonnet-4' }],
        },
      }
    }
    if (url === '/api/channel/default_base_urls') {
      return { data: { success: true, data: {} } }
    }
    return { data: { success: true, data: [] } }
  })

  const putSpy = vi.spyOn(api, 'put').mockResolvedValue({
    data: {
      success: true,
      data: {
        tag: 'upstream-a',
        ids: [11],
        created: 0,
        updated: 1,
        deleted: 1,
      },
    },
  })

  renderDrawer({ mode: 'edit', tag: 'upstream-a' })

  const baseUrlInput = await screen.findByDisplayValue('https://old.example')
  await userEvent.clear(baseUrlInput)
  await userEvent.type(baseUrlInput, 'https://new.example')

  const removeButtons = screen.getAllByRole('button', {
    name: 'Remove group entry',
  })
  await userEvent.click(removeButtons[1])
  expect(
    screen.getByText('1 sub-channel(s) marked for removal when you save.')
  ).toBeVisible()

  await userEvent.click(
    screen.getByRole('button', { name: 'Save Multi-Group Channel' })
  )

  await waitFor(() =>
    expect(putSpy).toHaveBeenCalledWith(
      '/api/channel/group',
      expect.objectContaining({
        original_tag: 'upstream-a',
        tag: 'upstream-a',
        shared: expect.objectContaining({
          type: 60,
          base_url: 'https://new.example',
        }),
        items: [
          expect.objectContaining({
            id: 11,
            key: '',
            group: 'default',
            models: 'gpt-4o',
          }),
        ],
        delete_ids: [12],
      }),
      expect.anything()
    )
  )
})
