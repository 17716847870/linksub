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
  createMemoryHistory,
  createRootRoute,
  createRouter,
  RouterProvider,
} from '@tanstack/react-router'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { toast } from 'sonner'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

import { api } from '@/lib/api'

import { UserAuthForm } from '../user-auth-form'

type CaptchaOptions = Parameters<NonNullable<Window['initAliyunCaptcha']>>[0]
let options: CaptchaOptions
let client: QueryClient

beforeEach(() => {
  localStorage.clear()
  vi.useFakeTimers()
  client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  })
  client.setQueryData(['status'], {
    turnstile_check: true,
    turnstile_site_key: 'scene',
    bot_protection_provider: 'aliyun',
    aliyun_captcha_scene_id: 'scene',
    aliyun_captcha_prefix: 'prefix',
    aliyun_captcha_region: 'cn',
    password_login_enabled: true,
  })
  window.initAliyunCaptcha = vi.fn((value) => {
    options = value
    value.getInstance({ hide: vi.fn(), show: vi.fn() })
  })
  vi.spyOn(api, 'post').mockResolvedValue({
    data: { success: false, message: 'Login failed' },
  })
})
afterEach(() => {
  cleanup()
  client.clear()
  vi.useRealTimers()
  vi.restoreAllMocks()
  delete window.initAliyunCaptcha
  delete window.AliyunCaptchaConfig
  localStorage.clear()
})

async function renderLogin() {
  const router = createRouter({
    routeTree: createRootRoute({ component: UserAuthForm }),
    history: createMemoryHistory({ initialEntries: ['/'] }),
  })
  await act(async () => {
    await router.load()
    render(
      <QueryClientProvider client={client}>
        <RouterProvider router={router} />
      </QueryClientProvider>
    )
    await Promise.resolve()
  })
}

it('places ready verification before login and keeps login disabled until a proof is supplied', async () => {
  await renderLogin()
  await act(async () => {
    vi.advanceTimersByTime(2000)
  })
  const verify = screen.getByRole('button', {
    name: 'Complete human verification',
  })
  const login = screen.getByRole('button', { name: 'Sign in' })
  expect(verify).toBeEnabled()
  expect(login).toBeDisabled()
  expect(
    verify.compareDocumentPosition(login) & Node.DOCUMENT_POSITION_FOLLOWING
  ).toBeTruthy()
  expect(
    screen.getByText('Please complete human verification before continuing')
  ).toBeVisible()
  act(() => options.success('proof'))
  expect(login).toBeEnabled()
  act(() => options.fail())
  expect(login).toBeDisabled()
})

it('asks for verification instead of claiming it is initializing when submission has no proof', async () => {
  const info = vi.spyOn(toast, 'info')
  await renderLogin()
  await act(async () => {
    vi.advanceTimersByTime(2000)
  })
  fireEvent.change(screen.getByLabelText('Username or Email'), {
    target: { value: 'person' },
  })
  fireEvent.change(screen.getByLabelText('Password'), {
    target: { value: 'password' },
  })
  const form = screen.getByRole('button', { name: 'Sign in' }).closest('form')
  if (!form) throw new Error('Expected login form')
  await act(async () => {
    fireEvent.submit(form)
  })
  expect(info).toHaveBeenCalledWith(
    'Please complete human verification before continuing'
  )
  expect(api.post).not.toHaveBeenCalled()
})
