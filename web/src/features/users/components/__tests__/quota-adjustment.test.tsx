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
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useState } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { Button } from '@/components/ui/button'
import { api } from '@/lib/api'
import {
  DEFAULT_CURRENCY_CONFIG,
  useSystemConfigStore,
} from '@/stores/system-config-store'

import { UserQuotaDialog } from '../user-quota-dialog'

const originalConfig = useSystemConfigStore.getState().config
const onSuccess = vi.fn()

function Fixture() {
  const [open, setOpen] = useState(true)
  return (
    <>
      <Button onClick={() => setOpen(true)}>Open adjustment</Button>
      <UserQuotaDialog
        open={open}
        onOpenChange={setOpen}
        userId={2}
        currentQuota={1000}
        onSuccess={onSuccess}
      />
    </>
  )
}

beforeEach(() => {
  useSystemConfigStore
    .getState()
    .setConfig({
      currency: {
        ...DEFAULT_CURRENCY_CONFIG,
        quotaPerUnit: 100,
        quotaDisplayType: 'USD',
      },
    })
  onSuccess.mockClear()
  vi.spyOn(api, 'post').mockResolvedValue({ data: { success: true } })
})

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  useSystemConfigStore.setState({ config: originalConfig })
})

describe('manual quota rebate selection', () => {
  it.each([false, true])(
    'submits an explicit rebate selection of %s for additions',
    async (enabled) => {
      const user = userEvent.setup()
      render(<Fixture />)
      const choice = screen.getByRole('switch', {
        name: 'Include this adjustment in referral rebates',
      })
      expect(choice).toBeChecked()
      expect(choice).not.toHaveAttribute('aria-disabled', 'true')
      await user.type(screen.getByRole('spinbutton'), '2')
      expect(choice).not.toHaveAttribute('aria-disabled', 'true')
      if (!enabled) {
        choice.focus()
        await user.keyboard(' ')
      }
      expect(choice).toHaveAttribute('aria-checked', String(enabled))
      await user.click(screen.getByRole('button', { name: 'Confirm' }))
      expect(api.post).toHaveBeenCalledExactlyOnceWith('/api/user/manage', {
        id: 2,
        action: 'add_quota',
        mode: 'add',
        value: 200,
        participate_in_rebate: enabled,
      })
      await waitFor(() =>
        expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
      )
      expect(onSuccess).toHaveBeenCalledTimes(1)
      await user.click(screen.getByRole('button', { name: 'Open adjustment' }))
      expect(screen.getByRole('switch')).toBeChecked()
    }
  )

  it('defaults to rebates for increased overrides and disables them for unchanged or lower balances', async () => {
    const user = userEvent.setup()
    render(<Fixture />)
    await user.click(screen.getByRole('button', { name: 'Override' }))
    const input = screen.getByRole('spinbutton')
    const choice = screen.getByRole('switch')
    await user.type(input, '10')
    expect(choice).toHaveAttribute('aria-disabled', 'true')
    await user.clear(input)
    await user.type(input, '5')
    expect(choice).toHaveAttribute('aria-disabled', 'true')
    await user.clear(input)
    await user.type(input, '12')
    expect(choice).not.toHaveAttribute('aria-disabled', 'true')
    expect(choice).toBeChecked()
    await user.click(screen.getByRole('button', { name: 'Confirm' }))
    expect(api.post).toHaveBeenCalledWith('/api/user/manage', {
      id: 2,
      action: 'add_quota',
      mode: 'override',
      value: 1200,
      participate_in_rebate: true,
    })
  })

  it('clears the selection when switching to subtraction and sends false', async () => {
    const user = userEvent.setup()
    render(<Fixture />)
    await user.type(screen.getByRole('spinbutton'), '2')
    expect(screen.getByRole('switch')).toBeChecked()
    await user.click(screen.getByRole('button', { name: 'Subtract' }))
    await user.type(screen.getByRole('spinbutton'), '2')
    expect(screen.getByRole('switch')).toHaveAttribute('aria-disabled', 'true')
    expect(screen.getByRole('switch')).not.toBeChecked()
    await user.click(screen.getByRole('button', { name: 'Confirm' }))
    expect(api.post).toHaveBeenCalledWith('/api/user/manage', {
      id: 2,
      action: 'add_quota',
      mode: 'subtract',
      value: 200,
      participate_in_rebate: false,
    })
  })

  it.each(['Cancel', 'Escape'])(
    'resets the per-adjustment choice after closing with %s',
    async (action) => {
      const user = userEvent.setup()
      render(<Fixture />)
      await user.type(screen.getByRole('spinbutton'), '2')
      await user.click(screen.getByRole('switch'))
      if (action === 'Cancel') {
        await user.click(screen.getByRole('button', { name: 'Cancel' }))
      } else {
        await user.keyboard('{Escape}')
      }
      await waitFor(() =>
        expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
      )
      await user.click(screen.getByRole('button', { name: 'Open adjustment' }))
      expect(screen.getByRole('switch')).toBeChecked()
      expect(screen.getByRole('spinbutton')).toHaveValue(null)
    }
  )

  it('prevents duplicate submissions while pending and preserves the selection after failure', async () => {
    let resolvePost!: (value: {
      data: { success: boolean; message?: string }
    }) => void
    vi.mocked(api.post).mockImplementation(
      () =>
        new Promise((resolve) => {
          resolvePost = resolve
        })
    )
    const user = userEvent.setup()
    render(<Fixture />)
    const input = screen.getByRole('spinbutton')
    await user.type(input, '2')
    expect(screen.getByRole('switch')).toBeChecked()
    await user.click(screen.getByRole('button', { name: 'Confirm' }))
    fireEvent.keyDown(input, { key: 'Enter' })
    expect(api.post).toHaveBeenCalledTimes(1)
    expect(screen.getByRole('switch')).toHaveAttribute('aria-disabled', 'true')
    expect(screen.getByRole('button', { name: 'Cancel' })).toBeDisabled()
    await act(async () =>
      resolvePost({ data: { success: false, message: 'Adjustment failed' } })
    )
    await waitFor(() =>
      expect(screen.getByRole('switch')).not.toHaveAttribute(
        'aria-disabled',
        'true'
      )
    )
    expect(screen.getByRole('switch')).toBeChecked()
    expect(input).toHaveValue(2)
    expect(onSuccess).not.toHaveBeenCalled()
  })
})
