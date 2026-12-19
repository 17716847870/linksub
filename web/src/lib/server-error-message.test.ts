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
import { AxiosError, AxiosHeaders } from 'axios'
import i18next from 'i18next'
import { describe, expect, test } from 'vitest'

import { AuthOperationError } from './secure-verification'
import {
  getServerErrorMessage,
  getServerErrorMessageKey,
  parseRetryAfterSeconds,
  translateServerText,
} from './server-error-message'

describe('server error message mapping', () => {
  test('maps the active-session limit to recovery instructions', () => {
    const message = getServerErrorMessageKey({ code: 'AUTH_SESSION_LIMIT' })

    expect(message ?? '').toMatch(/Sign out other sessions/)
    expect(message ?? '').toMatch(/reset your password/)
  })

  test('maps an Axios-shaped issuance limit to rolling-window guidance', () => {
    const message = getServerErrorMessageKey({
      response: { data: { code: 'AUTH_SESSION_ISSUANCE_LIMIT' } },
    })

    expect(message ?? '').toMatch(/rolling window/)
    expect(getServerErrorMessageKey({ code: 'UNKNOWN_CODE' })).toBe(null)
  })

  test('maps stable Telegram bind errors without exposing server text', () => {
    const expected = {
      TELEGRAM_BIND_DISABLED: 'Telegram binding is disabled.',
      TELEGRAM_BIND_INVALID_REQUEST:
        'The Telegram authorization request is invalid or expired.',
      TELEGRAM_BIND_FLOW_INVALID:
        'This Telegram binding request has expired or has already been used.',
      TELEGRAM_BIND_SESSION_INVALID:
        'The login session that started this Telegram binding is no longer valid.',
      TELEGRAM_BIND_ALREADY_BOUND: 'This Telegram account is already bound.',
      TELEGRAM_BIND_USER_DELETED: 'This user account no longer exists.',
      TELEGRAM_BIND_USER_DISABLED: 'This user account is disabled.',
      TELEGRAM_BIND_INTERNAL_ERROR:
        'Telegram binding failed. Please try again.',
    }

    for (const [code, message] of Object.entries(expected)) {
      expect(getServerErrorMessageKey({ code })).toBe(message)
    }

    expect(
      getServerErrorMessageKey({
        response: {
          data: { code: 'TELEGRAM_BIND_INTERNAL_ERROR', message: 'raw detail' },
        },
      })
    ).toBe(expected.TELEGRAM_BIND_INTERNAL_ERROR)
  })

  test('translates message_key with message_params in the active language', async () => {
    i18next.addResourceBundle('zhCN', 'translation', {
      'Quota value exceeds valid range, maximum is {{max}}':
        '额度超出有效范围，最大为 {{max}}',
    })
    await i18next.changeLanguage('zhCN')
    try {
      const data = {
        success: false,
        message: 'Quota value exceeds valid range, maximum is 100',
        message_key: 'Quota value exceeds valid range, maximum is {{max}}',
        message_params: { max: 100 },
      }

      expect(getServerErrorMessage(data)).toBe('额度超出有效范围，最大为 100')
      expect(
        getServerErrorMessage({ isAxiosError: true, response: { data } })
      ).toBe('额度超出有效范围，最大为 100')
    } finally {
      await i18next.changeLanguage('en')
    }
  })

  test('renders an untranslated message_key as English text', () => {
    expect(
      getServerErrorMessage({
        success: false,
        message: 'Channel 7 does not exist',
        message_key: 'Channel {{id}} does not exist',
        message_params: { id: 7 },
      })
    ).toBe('Channel 7 does not exist')
  })

  test('translates a backend source key and leaves upstream text as written', async () => {
    i18next.addResourceBundle('zhCN', 'translation', {
      'Task timed out': '任务超时',
    })
    await i18next.changeLanguage('zhCN')
    try {
      expect(translateServerText(i18next.t, 'Task timed out')).toBe('任务超时')
      const upstream = 'upstream said {{bad}} and $t(Task timed out)'
      expect(translateServerText(i18next.t, upstream)).toBe(upstream)
    } finally {
      await i18next.changeLanguage('en')
    }
  })

  test('parses Retry-After seconds from plain headers, AxiosHeaders, and HTTP dates', () => {
    expect(parseRetryAfterSeconds({ 'Retry-After': '45' })).toBe(45)
    expect(parseRetryAfterSeconds({ 'retry-after': '12.2' })).toBe(13)
    expect(
      parseRetryAfterSeconds(new AxiosHeaders({ 'Retry-After': '90' }))
    ).toBe(90)
    expect(parseRetryAfterSeconds({ 'retry-after': '0' })).toBeUndefined()
    expect(parseRetryAfterSeconds({ 'retry-after': 'invalid' })).toBeUndefined()

    const futureDate = new Date(Date.now() + 25_000).toUTCString()
    const parsedDate = parseRetryAfterSeconds({ 'retry-after': futureDate })
    expect(parsedDate).toBeGreaterThanOrEqual(24)
    expect(parsedDate).toBeLessThanOrEqual(26)
  })

  test('formats bare HTTP 429 responses cleanly instead of raw Axios status text', async () => {
    i18next.addResourceBundle('zhCN', 'translation', {
      'Too many requests. Please try again in {{seconds}} seconds.':
        '请求过于频繁，请在 {{seconds}} 秒后重试。',
      'Too many requests. Please try again later.':
        '请求过于频繁，请稍后再试。',
    })
    const bare429WithRetryAfter = new AxiosError(
      'Request failed with status code 429',
      'ERR_BAD_REQUEST',
      undefined,
      undefined,
      {
        data: '',
        status: 429,
        statusText: 'Too Many Requests',
        headers: new AxiosHeaders({ 'Retry-After': '42' }),
        config: { headers: new AxiosHeaders() },
      }
    )
    const bare429WithoutHeader = new AxiosError(
      'Request failed with status code 429',
      'ERR_BAD_REQUEST',
      undefined,
      undefined,
      {
        data: '',
        status: 429,
        statusText: 'Too Many Requests',
        headers: new AxiosHeaders(),
        config: { headers: new AxiosHeaders() },
      }
    )

    expect(getServerErrorMessage(bare429WithRetryAfter)).toBe(
      'Too many requests. Please try again in 42 seconds.'
    )
    expect(getServerErrorMessage(bare429WithoutHeader)).toBe(
      'Too many requests. Please try again later.'
    )
    expect(
      getServerErrorMessage(AuthOperationError.from(bare429WithRetryAfter))
    ).toBe('Too many requests. Please try again in 42 seconds.')

    // Specific server error code/message still wins over the generic 429 fallback.
    expect(
      getServerErrorMessage({
        isAxiosError: true,
        message: 'Request failed with status code 429',
        response: {
          status: 429,
          headers: { 'retry-after': '30' },
          data: { code: 'AUTH_SESSION_ISSUANCE_LIMIT' },
        },
      })
    ).toMatch(/rolling window/)

    await i18next.changeLanguage('zhCN')
    try {
      expect(getServerErrorMessage(bare429WithRetryAfter)).toBe(
        '请求过于频繁，请在 42 秒后重试。'
      )
      expect(getServerErrorMessage(bare429WithoutHeader)).toBe(
        '请求过于频繁，请稍后再试。'
      )
      expect(
        getServerErrorMessage(AuthOperationError.from(bare429WithRetryAfter))
      ).toBe('请求过于频繁，请在 42 秒后重试。')
    } finally {
      await i18next.changeLanguage('en')
    }
  })
})
