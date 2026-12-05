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
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { ComboboxInput } from '../combobox-input'

function mockRect(rect: {
  top: number
  left: number
  width: number
  height: number
}): DOMRect {
  return {
    top: rect.top,
    left: rect.left,
    width: rect.width,
    height: rect.height,
    right: rect.left + rect.width,
    bottom: rect.top + rect.height,
    x: rect.left,
    y: rect.top,
    toJSON: () => ({}),
  }
}

describe('ComboboxInput positioning inside transformed dialogs', () => {
  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('subtracts the transformed dialog origin so the dropdown aligns directly under the input', async () => {
    const user = userEvent.setup()
    render(
      <div role='dialog' style={{ translate: '-50% -50%' }}>
        <ComboboxInput
          aria-label='Model'
          allowCustomValue
          value=''
          onValueChange={() => {}}
          options={[
            { value: 'deepseek-v4.1-flash', label: 'deepseek-v4.1-flash' },
            {
              value: 'deepseek-v4.1-flash-1017',
              label: 'deepseek-v4.1-flash-1017',
            },
          ]}
        />
      </div>
    )

    const dialog = screen.getByRole('dialog')
    const input = screen.getByRole('combobox', { name: 'Model' })
    Object.defineProperty(dialog, 'clientHeight', { value: 500 })
    vi.spyOn(dialog, 'getBoundingClientRect').mockReturnValue(
      mockRect({ top: 120, left: 400, width: 640, height: 500 })
    )
    vi.spyOn(input, 'getBoundingClientRect').mockReturnValue(
      mockRect({ top: 260, left: 424, width: 560, height: 36 })
    )

    await user.click(input)
    const listbox = screen.getByRole('listbox')
    const popup = listbox.parentElement
    expect(popup).not.toBeNull()
    expect(popup?.style.position).toBe('fixed')
    expect(popup?.style.left).toBe('24px')
    expect(popup?.style.top).toBe('180px')
    expect(popup?.style.width).toBe('560px')
  })

  it('flips upward when space below inside the dialog is tighter than space above', async () => {
    const user = userEvent.setup()
    render(
      <div role='dialog' style={{ transform: 'translate(-50%, -50%)' }}>
        <ComboboxInput
          aria-label='Model'
          allowCustomValue
          value=''
          onValueChange={() => {}}
          options={[
            { value: 'deepseek-v4.1-flash', label: 'deepseek-v4.1-flash' },
          ]}
        />
      </div>
    )

    const dialog = screen.getByRole('dialog')
    const input = screen.getByRole('combobox', { name: 'Model' })
    Object.defineProperty(dialog, 'clientHeight', { value: 500 })
    vi.spyOn(dialog, 'getBoundingClientRect').mockReturnValue(
      mockRect({ top: 100, left: 300, width: 600, height: 500 })
    )
    vi.spyOn(input, 'getBoundingClientRect').mockReturnValue(
      mockRect({ top: 520, left: 324, width: 552, height: 36 })
    )

    await user.click(input)
    const popup = screen.getByRole('listbox').parentElement
    expect(popup).not.toBeNull()
    expect(popup?.style.top).toBe('')
    expect(popup?.style.bottom).toBe('84px')
    expect(popup?.style.left).toBe('24px')
  })
})
