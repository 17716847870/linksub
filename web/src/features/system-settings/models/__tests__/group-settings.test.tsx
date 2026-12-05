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
import { zodResolver } from '@hookform/resolvers/zod'
import {
  fireEvent,
  render,
  screen,
  within,
  waitFor,
} from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useState } from 'react'
import { useForm } from 'react-hook-form'
import { describe, expect, it, vi } from 'vitest'
import { z } from 'zod'

import { SettingsPageProvider } from '../../components/settings-page-context'
import { positiveIntegerSchema } from '../../utils/numeric-field'
import { GroupRatioForm } from '../group-ratio-form'

const defaults = {
  GroupRatio: '{"default":1,"vip":0.8}',
  TopupGroupRatio: '{"vip":1.2}',
  UserUsableGroups: '{"default":"Standard access","vip":"Premium access"}',
  GroupGroupRatio: '{}',
  GroupRatioExpr: '{}',
  AutoGroups: '["default","vip"]',
  MaxTokenAutoGroups: 5,
  DefaultUseAutoGroup: false,
  GroupSpecialUsableGroup: '{}',
}

const schema = z.object({
  GroupRatio: z.string(),
  TopupGroupRatio: z.string(),
  UserUsableGroups: z.string(),
  GroupGroupRatio: z.string(),
  GroupRatioExpr: z.string().optional(),
  AutoGroups: z.string(),
  MaxTokenAutoGroups: positiveIntegerSchema('Enter a positive integer'),
  DefaultUseAutoGroup: z.boolean(),
  GroupSpecialUsableGroup: z.string(),
})

type FixtureValues = z.infer<typeof schema>

function Fixture(props: {
  onSave?: (values: FixtureValues) => Promise<void>
  initial?: Partial<typeof defaults>
  isSaving?: boolean
  modelOptions?: string[]
  modelsByGroup?: Record<string, string[]>
}) {
  const [actions, setActions] = useState<HTMLDivElement | null>(null)
  const form = useForm({
    defaultValues: { ...defaults, ...props.initial },
    resolver: zodResolver(schema),
  })
  return (
    <SettingsPageProvider actionsContainer={actions}>
      <div ref={setActions} />
      <GroupRatioForm
        form={form}
        onSave={props.onSave ?? (async () => {})}
        isSaving={props.isSaving ?? false}
        modelOptions={props.modelOptions}
        modelsByGroup={props.modelsByGroup}
      />
    </SettingsPageProvider>
  )
}

describe('group settings workspace', () => {
  it('filters by description and clears search without discarding edits', async () => {
    const user = userEvent.setup()
    render(<Fixture />)
    const search = screen.getByRole('textbox', {
      name: 'Search groups by name or description',
    })
    await user.type(search, 'PREMIUM')
    expect(screen.getAllByRole('textbox', { name: 'Group name' })).toHaveLength(
      1
    )
    expect(screen.getByRole('textbox', { name: 'Group name' })).toHaveValue(
      'vip'
    )
    await user.clear(screen.getByRole('spinbutton', { name: 'Ratio' }))
    await user.type(screen.getByRole('spinbutton', { name: 'Ratio' }), '0.6')
    await user.click(screen.getByRole('button', { name: 'Clear search' }))
    expect(screen.getAllByRole('textbox', { name: 'Group name' })).toHaveLength(
      2
    )
    expect(screen.getAllByRole('spinbutton', { name: 'Ratio' })[1]).toHaveValue(
      0.6
    )
    await user.type(search, 'missing')
    expect(screen.getByText('No results found')).toBeVisible()
    await user.click(screen.getByRole('button', { name: 'Add group' }))
    expect(search).toHaveValue('')
    expect(
      screen
        .getAllByRole<HTMLInputElement>('textbox', { name: 'Group name' })
        .map((input) => input.value)
    ).toEqual(['group_1', 'default', 'vip'])
    expect(screen.getAllByRole('spinbutton', { name: 'Ratio' })[2]).toHaveValue(
      0.6
    )
  })

  it('prepends consecutive new groups and saves them without changing existing settings', async () => {
    const user = userEvent.setup()
    const onSave = vi.fn(async (_values: FixtureValues) => {})
    render(<Fixture onSave={onSave} />)

    await user.click(screen.getByRole('button', { name: 'Add group' }))
    await user.click(screen.getByRole('button', { name: 'Add group' }))
    expect(
      screen
        .getAllByRole<HTMLInputElement>('textbox', { name: 'Group name' })
        .map((input) => input.value)
    ).toEqual(['group_2', 'group_1', 'default', 'vip'])

    await user.click(
      screen.getByRole('button', { name: 'Save group settings' })
    )
    await waitFor(() => expect(onSave).toHaveBeenCalled())
    const saved = onSave.mock.calls[0][0]
    expect(JSON.parse(saved.GroupRatio)).toEqual({
      group_2: 1,
      group_1: 1,
      default: 1,
      vip: 0.8,
    })
    expect(JSON.parse(saved.UserUsableGroups)).toEqual({
      group_2: '',
      group_1: '',
      default: 'Standard access',
      vip: 'Premium access',
    })
    expect(JSON.parse(saved.TopupGroupRatio)).toEqual({ vip: 1.2 })
    expect(saved.AutoGroups).toBe(defaults.AutoGroups)
  })

  it('keeps unfinished visibility rules while switching sections and supports keyboard tabs', async () => {
    const user = userEvent.setup()
    render(
      <Fixture
        initial={{
          GroupSpecialUsableGroup: '{"vip":{"+:default":"Standard"}}',
        }}
      />
    )
    const pricing = screen.getByRole('tab', { name: 'Pricing groups' })
    pricing.focus()
    await user.keyboard('{ArrowRight}{Enter}')
    expect(
      screen.getByRole('tab', { name: 'Special ratio rules' })
    ).toHaveAttribute('aria-selected', 'true')
    expect(
      screen.queryByRole('table', { name: 'Pricing groups' })
    ).not.toBeInTheDocument()
    await user.click(screen.getByRole('tab', { name: 'Group visibility' }))
    await user.click(screen.getByRole('button', { name: 'Add rule' }))
    expect(
      screen.getAllByRole('combobox', { name: 'Group name' })
    ).toHaveLength(2)
    await user.click(pricing)
    await user.click(screen.getByRole('tab', { name: 'Group visibility' }))
    expect(
      screen.getAllByRole('combobox', { name: 'Group name' })
    ).toHaveLength(2)
    const toggle = screen.getByRole('button', { name: 'Rules for vip' })
    await user.click(toggle)
    expect(toggle).toHaveAttribute('aria-expanded', 'false')
    await user.click(screen.getByRole('button', { name: 'Add rule' }))
    expect(toggle).toHaveAttribute('aria-expanded', 'true')
  })

  it('reorders and removes auto groups with named controls and saves across sections', async () => {
    const user = userEvent.setup()
    const onSave = vi.fn(async (_values: FixtureValues) => {})
    render(<Fixture onSave={onSave} />)
    await user.click(screen.getByRole('tab', { name: 'Auto group order' }))
    const list = screen.getByRole('list', { name: 'Auto group order' })
    expect(
      screen.getByRole('button', { name: 'Move default up' })
    ).toBeDisabled()
    expect(screen.getByRole('button', { name: 'Move vip down' })).toBeDisabled()
    await user.click(screen.getByRole('button', { name: 'Move vip up' }))
    expect(within(list).getAllByRole('listitem')[0]).toHaveTextContent('vip')
    await user.click(
      screen.getByRole('switch', { name: 'Default to auto groups' })
    )
    await user.click(screen.getByRole('button', { name: 'Remove default' }))
    expect(screen.getByRole('button', { name: 'Move vip up' })).toBeDisabled()
    expect(screen.getByRole('button', { name: 'Move vip down' })).toBeDisabled()
    await user.click(screen.getByRole('tab', { name: 'Pricing groups' }))
    await user.click(
      screen.getByRole('button', { name: 'Save group settings' })
    )
    await waitFor(() => expect(onSave).toHaveBeenCalled())
    expect(onSave.mock.calls[0]?.[0]).toEqual(
      expect.objectContaining({
        AutoGroups: '[\n  "vip"\n]',
        DefaultUseAutoGroup: true,
      })
    )
  })

  it('reorders from the drag handle with arrow keys, preserves unknown groups and saves the new order', async () => {
    const user = userEvent.setup()
    const onSave = vi.fn(async (_values: FixtureValues) => {})
    render(
      <Fixture
        onSave={onSave}
        initial={{
          AutoGroups: '["default","vip","retired"]',
          MaxTokenAutoGroups: 1,
        }}
      />
    )
    await user.click(screen.getByRole('tab', { name: 'Auto group order' }))
    const list = screen.getByRole('list', { name: 'Auto group order' })
    const handle = screen.getByRole('button', {
      name: 'Drag default to reorder',
    })
    handle.focus()
    await user.keyboard('{ArrowUp}')
    expect(within(list).getAllByRole('listitem')[0]).toHaveTextContent(
      'default'
    )
    await user.keyboard('{ArrowDown}{ArrowDown}{ArrowDown}')
    expect(within(list).getAllByRole('listitem')[2]).toHaveTextContent(
      'default'
    )
    expect(handle).toHaveFocus()
    await user.keyboard('{ArrowUp}')
    expect(within(list).getAllByRole('listitem')[1]).toHaveTextContent(
      'default'
    )
    expect(screen.getByText('Not in pricing table')).toBeVisible()
    await user.click(screen.getByRole('tab', { name: 'Pricing groups' }))
    await user.click(
      screen.getByRole('button', { name: 'Save group settings' })
    )
    await waitFor(() => expect(onSave).toHaveBeenCalled())
    expect(JSON.parse(onSave.mock.calls[0][0].AutoGroups)).toEqual([
      'vip',
      'default',
      'retired',
    ])
  })

  it('keeps a single auto group unchanged when using its drag handle keyboard controls', async () => {
    const user = userEvent.setup()
    render(<Fixture initial={{ AutoGroups: '["default"]' }} />)
    await user.click(screen.getByRole('tab', { name: 'Auto group order' }))
    const handle = screen.getByRole('button', {
      name: 'Drag default to reorder',
    })
    handle.focus()
    await user.keyboard('{ArrowUp}{ArrowDown}')
    const list = screen.getByRole('list', { name: 'Auto group order' })
    expect(within(list).getAllByRole('listitem')).toHaveLength(1)
    expect(within(list).getByRole('listitem')).toHaveTextContent('default')
    expect(handle).toHaveFocus()
    expect(
      screen.getByRole('button', { name: 'Move default up' })
    ).toBeDisabled()
    expect(
      screen.getByRole('button', { name: 'Move default down' })
    ).toBeDisabled()
  })

  it('opens the auto section and focuses its invalid limit when saving from another section', async () => {
    const user = userEvent.setup()
    const onSave = vi.fn(async (_values: FixtureValues) => {})
    render(<Fixture onSave={onSave} />)
    await user.click(screen.getByRole('tab', { name: 'Auto group order' }))
    fireEvent.change(
      screen.getByRole('spinbutton', {
        name: 'Maximum custom groups per token',
      }),
      { target: { value: '0' } }
    )
    await user.click(screen.getByRole('tab', { name: 'Pricing groups' }))
    await user.click(
      screen.getByRole('button', { name: 'Save group settings' })
    )
    await waitFor(() =>
      expect(
        screen.getByRole('tab', { name: 'Auto group order' })
      ).toHaveAttribute('aria-selected', 'true')
    )
    const input = screen.getByRole('spinbutton', {
      name: 'Maximum custom groups per token',
    })
    expect(input).toHaveAttribute('aria-invalid', 'true')
    await waitFor(() => expect(input).toHaveFocus())
    expect(screen.getByText('Enter a positive integer')).toBeVisible()
    expect(onSave).not.toHaveBeenCalled()
  })

  it('shows empty state guidance and disables save during a pending request', async () => {
    const user = userEvent.setup()
    render(
      <Fixture
        isSaving
        initial={{
          GroupRatio: '{}',
          TopupGroupRatio: '{}',
          UserUsableGroups: '{}',
          AutoGroups: '[]',
        }}
      />
    )
    expect(
      screen.getByText('No groups yet. Add a group to get started.')
    ).toBeVisible()
    expect(screen.getByRole('button', { name: 'Saving...' })).toBeDisabled()
    await user.click(screen.getByRole('tab', { name: 'Special ratio rules' }))
    expect(
      screen.getByText('Base group ratios apply until you add an override.')
    ).toBeVisible()
    await user.click(screen.getByRole('tab', { name: 'Auto group order' }))
    expect(screen.getByText('No auto groups configured')).toBeVisible()
  })

  it('preserves pricing edits when switching between visual and JSON editors', async () => {
    const user = userEvent.setup()
    render(<Fixture />)
    await user.clear(
      screen.getAllByRole('textbox', { name: 'Group description' })[1]
    )
    await user.type(
      screen.getAllByRole('textbox', { name: 'Group description' })[1],
      'Updated description'
    )
    await user.click(screen.getByRole('button', { name: 'Switch to JSON' }))
    await user.click(screen.getByRole('button', { name: 'Switch to Visual' }))
    expect(
      screen.getAllByRole('textbox', { name: 'Group description' })[1]
    ).toHaveValue('Updated description')
  })

  it('manages fixed and per-model dynamic special ratios together while preserving general rules', async () => {
    const user = userEvent.setup()
    const onSave = vi.fn(async (_values: FixtureValues) => {})
    const generalPeakExpr = 'hour("Asia/Shanghai") >= 9 ? 0.15 : 0.2'
    render(
      <Fixture
        onSave={onSave}
        modelOptions={['deepseek-v4.1-flash', 'deepseek-v4.1-flash-1017']}
        initial={{
          GroupRatio: '{"default":1,"ds":0.2,"downstream":1}',
          GroupGroupRatio: '{"downstream":{"ds":0.17}}',
          GroupRatioExpr: JSON.stringify({
            'ds::deepseek-v4.1-flash': generalPeakExpr,
          }),
        }}
      />
    )

    await user.click(screen.getByRole('tab', { name: 'Special ratio rules' }))
    expect(
      screen.getByRole('button', { name: 'Rules for downstream' })
    ).toBeVisible()
    expect(screen.getByText('All models')).toBeVisible()
    expect(screen.getByText('0.17')).toBeVisible()

    // Open add override dialog for downstream and switch to Specific model (dynamic)
    await user.click(screen.getByRole('button', { name: 'Add ratio override' }))
    const dialog = screen.getByRole('dialog')
    await user.click(
      within(dialog).getByRole('tab', { name: 'Specific model (dynamic)' })
    )

    // Pick billing group "ds"
    await user.click(
      within(dialog).getByRole('combobox', { name: 'Select a group' })
    )
    await user.click(screen.getByRole('option', { name: 'ds' }))

    // Enter model "deepseek-v4.1-flash" — general rule preview and Copy button appear
    const modelInput = within(dialog).getByRole('combobox', { name: 'Model' })
    await user.type(modelInput, 'deepseek-v4.1-flash')
    expect(
      within(dialog).getByText(/General rule for this model/i)
    ).toBeVisible()

    // Copy general rule and customize to 0.13 / 0.17
    await user.click(
      within(dialog).getByRole('button', { name: 'Copy general rule' })
    )
    const exprBox = within(dialog).getByLabelText('Ratio or time expression')
    expect(exprBox).toHaveValue(generalPeakExpr)

    // Invalid expression disables Add and shows alert
    fireEvent.change(exprBox, { target: { value: 'p * 0.1' } })
    expect(within(dialog).getByRole('alert')).toBeVisible()
    expect(within(dialog).getByRole('button', { name: 'Add' })).toBeDisabled()

    // Valid custom expression enables Add and saves cleanly
    const downstreamExpr = 'hour("Asia/Shanghai") >= 9 ? 0.13 : 0.17'
    fireEvent.change(exprBox, { target: { value: downstreamExpr } })
    const addButton = within(dialog).getByRole('button', { name: 'Add' })
    expect(addButton).toBeEnabled()
    await user.click(addButton)

    // Unified table now displays both All models (0.17) and deepseek-v4.1-flash (Dynamic)
    expect(screen.getByText('deepseek-v4.1-flash')).toBeVisible()
    expect(screen.getByText('Dynamic')).toBeVisible()

    await user.click(
      screen.getByRole('button', { name: 'Save group settings' })
    )
    await waitFor(() => expect(onSave).toHaveBeenCalled())
    const saved = onSave.mock.calls[0][0]
    expect(JSON.parse(saved.GroupGroupRatio)).toEqual({
      downstream: { ds: 0.17 },
    })
    expect(JSON.parse(saved.GroupRatioExpr ?? '{}')).toEqual({
      'ds::deepseek-v4.1-flash': generalPeakExpr,
      'downstream=>ds::deepseek-v4.1-flash': downstreamExpr,
    })

    // Removing the user group removes both its static and model rules, keeping general rules intact
    await user.click(screen.getByRole('button', { name: 'Remove downstream' }))
    await user.click(
      screen.getByRole('button', { name: 'Save group settings' })
    )
    await waitFor(() => expect(onSave).toHaveBeenCalledTimes(2))
    const savedAfterRemove = onSave.mock.calls[1][0]
    expect(JSON.parse(savedAfterRemove.GroupGroupRatio)).toEqual({})
    expect(JSON.parse(savedAfterRemove.GroupRatioExpr ?? '{}')).toEqual({
      'ds::deepseek-v4.1-flash': generalPeakExpr,
    })
  })

  it('scopes model options to the selected billing group and resets stale models on group switch', async () => {
    const user = userEvent.setup()
    render(
      <Fixture
        modelsByGroup={{
          ds: ['deepseek-v4.1-flash', 'deepseek-v4.1-flash-1017'],
          other: ['site-wide-z-image', 'novelai-v5'],
        }}
        initial={{
          GroupRatio: '{"ds":0.2,"other":0.4,"downstream":1}',
          GroupGroupRatio: '{"downstream":{"ds":0.17}}',
        }}
      />
    )

    await user.click(screen.getByRole('tab', { name: 'Special ratio rules' }))
    await user.click(screen.getByRole('button', { name: 'Add ratio override' }))
    const dialog = screen.getByRole('dialog')
    await user.click(
      within(dialog).getByRole('tab', { name: 'Specific model (dynamic)' })
    )

    // Model selector stays disabled until a billing group is selected
    const modelInput = within(dialog).getByRole('combobox', { name: 'Model' })
    expect(modelInput).toBeDisabled()

    // Select "ds" billing group -> only ds models appear, never models from "other"
    await user.click(
      within(dialog).getByRole('combobox', { name: 'Select a group' })
    )
    await user.click(screen.getByRole('option', { name: 'ds' }))
    expect(modelInput).toBeEnabled()

    await user.click(modelInput)
    const dsListbox = within(dialog).getByRole('listbox')
    expect(
      within(dsListbox).getByRole('option', { name: 'deepseek-v4.1-flash' })
    ).toBeVisible()
    expect(
      within(dsListbox).getByRole('option', {
        name: 'deepseek-v4.1-flash-1017',
      })
    ).toBeVisible()
    expect(
      within(dsListbox).queryByRole('option', { name: 'site-wide-z-image' })
    ).not.toBeInTheDocument()

    // Select a ds model, then switch billing group to "other" -> clears stale model and shows other models
    await user.click(
      within(dsListbox).getByRole('option', { name: 'deepseek-v4.1-flash' })
    )
    expect(modelInput).toHaveValue('deepseek-v4.1-flash')

    await user.click(
      within(dialog).getByRole('combobox', { name: 'Select a group' })
    )
    await user.click(screen.getByRole('option', { name: 'other' }))
    expect(modelInput).toHaveValue('')

    await user.click(modelInput)
    const otherListbox = within(dialog).getByRole('listbox')
    expect(
      within(otherListbox).getByRole('option', { name: 'site-wide-z-image' })
    ).toBeVisible()
    expect(
      within(otherListbox).queryByRole('option', {
        name: 'deepseek-v4.1-flash',
      })
    ).not.toBeInTheDocument()
  })
})
