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
import { act, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { createRef } from 'react'
import { afterEach, expect, it, vi } from 'vitest'

import { DEEPSEEK_PEAK_CONDITION } from '@/features/pricing/lib/group-ratio-expr'
import { api } from '@/lib/api'

import {
  ModelPricingEditorPanel,
  type ModelPricingEditorPanelHandle,
} from '../model-pricing-sheet'

let client: QueryClient | undefined

afterEach(() => {
  client?.clear()
  vi.restoreAllMocks()
})

function renderEditor(
  editData: Parameters<typeof ModelPricingEditorPanel>[0]['editData']
) {
  client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  vi.spyOn(api, 'get').mockImplementation((url) => {
    if (url === '/api/group/') {
      return Promise.resolve({ data: { success: true, data: ['a', 'b'] } })
    }
    if (url === '/api/pricing') {
      return Promise.resolve({
        data: {
          success: true,
          data: [],
          vendors: [],
          group_ratio: { a: 0.4, b: 0.2 },
          usable_group: {},
          supported_endpoint: {},
          auto_groups: [],
        },
      })
    }
    return Promise.resolve({ data: { success: true, data: {} } })
  })

  const ref = createRef<ModelPricingEditorPanelHandle>()
  render(
    <QueryClientProvider client={client}>
      <ModelPricingEditorPanel ref={ref} editData={editData} />
    </QueryClientProvider>
  )
  return ref
}

it('adds a group override, applies the DeepSeek peak/off-peak preset, and commits it in draft', async () => {
  const user = userEvent.setup()
  const ref = renderEditor({
    name: 'deepseek-v4-flash',
    billingMode: 'tiered_expr',
    billingExpr: 'tier("base", p * 0.3 + c * 1.2)',
  })

  const groupInput = screen.getByLabelText('Select group')
  await user.type(groupInput, 'b')
  await user.click(screen.getByRole('button', { name: 'Add group override' }))

  await user.click(
    screen.getByRole('button', { name: 'DeepSeek peak / off-peak' })
  )

  const textarea = screen.getByLabelText('Ratio expression for group b')
  expect(textarea).toHaveValue(`${DEEPSEEK_PEAK_CONDITION} ? 0.15 : 0.2`)

  let committed = null
  await act(async () => {
    committed = await ref.current?.commitDraft()
  })
  expect(committed).toMatchObject({
    name: 'deepseek-v4-flash',
    groupRatioExpr: {
      b: `${DEEPSEEK_PEAK_CONDITION} ? 0.15 : 0.2`,
    },
  })
})

it('blocks commit when a group ratio override expression is invalid and allows removing it', async () => {
  const user = userEvent.setup()
  const ref = renderEditor({
    name: 'deepseek-v4-flash',
    billingMode: 'tiered_expr',
    billingExpr: 'tier("base", p * 0.3 + c * 1.2)',
    groupRatioExpr: { b: '0.15' },
  })

  const textarea = screen.getByLabelText('Ratio expression for group b')
  await user.clear(textarea)
  await user.type(textarea, 'p * 0.2')

  expect(textarea).toHaveAttribute('data-billing-invalid', 'true')
  let committed: unknown = 'unset'
  await act(async () => {
    committed = await ref.current?.commitDraft()
  })
  expect(committed).toBeNull()

  await user.click(
    screen.getByRole('button', { name: 'Remove group override b' })
  )
  await act(async () => {
    committed = await ref.current?.commitDraft()
  })
  expect(committed).toMatchObject({
    name: 'deepseek-v4-flash',
    groupRatioExpr: {},
  })
})

it('supports adding both general and user-group-specific dynamic overrides on the same billing group', async () => {
  const user = userEvent.setup()
  const ref = renderEditor({
    name: 'deepseek-v4-flash',
    billingMode: 'tiered_expr',
    billingExpr: 'tier("base", p * 0.3 + c * 1.2)',
    groupRatioExpr: { b: `${DEEPSEEK_PEAK_CONDITION} ? 0.15 : 0.2` },
  })

  const userGroupInput = screen.getByLabelText('User group')
  await user.type(userGroupInput, 'partner')
  const groupInput = screen.getByLabelText('Select group')
  await user.type(groupInput, 'b')
  await user.click(screen.getByRole('button', { name: 'Add group override' }))

  const textarea = screen.getByLabelText(
    'Ratio expression for group partner → b'
  )
  await user.clear(textarea)
  await user.type(textarea, '0.13')

  let committed = null
  await act(async () => {
    committed = await ref.current?.commitDraft()
  })
  expect(committed).toMatchObject({
    name: 'deepseek-v4-flash',
    groupRatioExpr: {
      b: `${DEEPSEEK_PEAK_CONDITION} ? 0.15 : 0.2`,
      'partner=>b': '0.13',
    },
  })
})
