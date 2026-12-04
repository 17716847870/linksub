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
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

import { AliyunCaptcha } from '../aliyun-captcha'

type Options = Parameters<NonNullable<Window['initAliyunCaptcha']>>[0]
let options: Options
const hide = vi.fn()
const show = vi.fn()
const onVerify = vi.fn()
const onExpire = vi.fn()
const props = {
  sceneId: 'scene',
  prefix: 'prefix',
  region: 'cn' as const,
  onVerify,
  onExpire,
}

beforeEach(() => {
  vi.useFakeTimers()
  vi.clearAllMocks()
  window.initAliyunCaptcha = vi.fn((value) => {
    options = value
    value.getInstance({ hide, show })
  })
})
afterEach(() => {
  cleanup()
  vi.useRealTimers()
  delete window.initAliyunCaptcha
  delete window.AliyunCaptchaConfig
  document
    .querySelectorAll('script[src*="aliyunCaptcha"]')
    .forEach((script) => script.remove())
})

it('initializes the selected scene and passes the unchanged V3 proof to the application', async () => {
  render(<AliyunCaptcha {...props} />)
  expect(screen.getByRole('button', { name: 'Loading...' })).toBeDisabled()
  await act(async () => {
    await Promise.resolve()
    vi.advanceTimersByTime(2000)
  })
  expect(window.AliyunCaptchaConfig).toEqual({ region: 'cn', prefix: 'prefix' })
  expect(options.SceneId).toBe('scene')
  expect(options.mode).toBe('popup')
  expect(
    screen.getByRole('button', { name: 'Complete human verification' })
  ).toBeEnabled()
  act(() => options.success('opaque+proof/=='))
  expect(onVerify).toHaveBeenCalledWith('opaque+proof/==')
  expect(
    screen.getByRole('button', { name: 'Verification completed' })
  ).toBeDisabled()
})

it('clears expired proofs and requires a fresh challenge', async () => {
  render(<AliyunCaptcha {...props} />)
  await act(async () => {
    await Promise.resolve()
  })
  act(() => options.success('proof'))
  onExpire.mockClear()
  await act(async () => {
    vi.advanceTimersByTime(80000)
    await Promise.resolve()
  })
  expect(onExpire).toHaveBeenCalled()
  expect(
    screen.queryByRole('button', { name: 'Verification completed' })
  ).not.toBeInTheDocument()
})

it('clears a proof and keeps submission unavailable when initialization fails', async () => {
  render(<AliyunCaptcha {...props} />)
  await act(async () => {
    await Promise.resolve()
  })
  onExpire.mockClear()
  act(() => options.onError())
  await act(async () => {
    vi.advanceTimersByTime(2000)
  })
  expect(onExpire).toHaveBeenCalled()
  expect(screen.getByRole('alert')).toHaveTextContent(
    'Unable to load human verification. Please retry.'
  )
  expect(
    screen.getByRole('button', { name: 'Complete human verification' })
  ).toBeDisabled()
  expect(onVerify).not.toHaveBeenCalled()
})

it('ignores callbacks from a captcha after its page unmounts', async () => {
  const view = render(<AliyunCaptcha {...props} />)
  await act(async () => {
    await Promise.resolve()
  })
  view.unmount()
  act(() => options.success('stale-proof'))
  expect(hide).toHaveBeenCalled()
  expect(onVerify).not.toHaveBeenCalled()
})

it('shows retry instead of accepting verification when the SDK script cannot load', async () => {
  delete window.initAliyunCaptcha
  render(<AliyunCaptcha {...props} />)
  const script = document.querySelector(
    'script[src="https://o.alicdn.com/captcha-frontend/aliyunCaptcha/AliyunCaptcha.js"]'
  )
  expect(script).not.toBeNull()
  if (!script) throw new Error('Expected captcha script')
  await act(async () => {
    fireEvent.error(script)
    await Promise.resolve()
  })
  expect(screen.getByRole('alert')).toBeInTheDocument()
  expect(screen.getByRole('button', { name: 'Retry' })).toBeEnabled()
  expect(onVerify).not.toHaveBeenCalled()
})

it('opens the provider challenge when the user clicks the ready verification button', async () => {
  render(<AliyunCaptcha {...props} />)
  await act(async () => {
    await Promise.resolve()
    vi.advanceTimersByTime(2000)
  })
  fireEvent.click(
    screen.getByRole('button', { name: 'Complete human verification' })
  )
  expect(show).toHaveBeenCalledTimes(1)
  expect(onVerify).not.toHaveBeenCalled()
})

it('shows an error instead of silently ignoring a failed challenge trigger', async () => {
  show.mockImplementationOnce(() => {
    throw new Error('Provider cannot open challenge')
  })
  render(<AliyunCaptcha {...props} />)
  await act(async () => {
    await Promise.resolve()
    vi.advanceTimersByTime(2000)
  })
  fireEvent.click(
    screen.getByRole('button', { name: 'Complete human verification' })
  )
  expect(screen.getByRole('alert')).toHaveTextContent(
    'Unable to load human verification. Please retry.'
  )
  expect(onVerify).not.toHaveBeenCalled()
})

it('opens verification when the focused trigger is activated with Enter', async () => {
  render(<AliyunCaptcha {...props} />)
  await act(async () => {
    await Promise.resolve()
    vi.advanceTimersByTime(2000)
  })
  vi.useRealTimers()
  const user = userEvent.setup()
  screen.getByRole('button', { name: 'Complete human verification' }).focus()
  await user.keyboard('{Enter}')
  expect(show).toHaveBeenCalledTimes(1)
})

it('starts a traceless challenge when the provider exposes its dedicated trigger', async () => {
  const startTracelessVerification = vi.fn()
  window.initAliyunCaptcha = vi.fn((value) => {
    value.getInstance({ hide, startTracelessVerification })
  })
  render(<AliyunCaptcha {...props} />)
  await act(async () => {
    await Promise.resolve()
    vi.advanceTimersByTime(2000)
  })
  fireEvent.click(
    screen.getByRole('button', { name: 'Complete human verification' })
  )
  expect(startTracelessVerification).toHaveBeenCalledTimes(1)
  expect(onVerify).not.toHaveBeenCalled()
})
