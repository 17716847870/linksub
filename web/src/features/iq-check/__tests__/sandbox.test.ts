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
import { describe, expect, test } from 'vitest'

import {
  buildSandboxedHtmlDoc,
  formatDurationMs,
  formatIntervalSummary,
  formatIQCheckRetention,
} from '../lib/sandbox'

describe('IQ Check sandbox and formatting helpers', () => {
  test('injects restrictive CSP meta tag inside existing head element', () => {
    const html =
      '<!DOCTYPE html><html><head><title>Demo</title></head><body><h1>Hi</h1></body></html>'
    const doc = buildSandboxedHtmlDoc(html)

    expect(doc).toContain('http-equiv="Content-Security-Policy"')
    expect(doc).toContain("connect-src 'none'")
    expect(doc).toContain("object-src 'none'")
    expect(doc).toContain("base-uri 'none'")
    expect(doc).toContain("form-action 'none'")
    expect(doc).toContain('<title>Demo</title>')
  })

  test('wraps bare HTML fragments in a complete sandboxed document', () => {
    const doc = buildSandboxedHtmlDoc('<div>Canvas</div>')

    expect(doc).toMatch(/^<!DOCTYPE html><html><head>/)
    expect(doc).toContain('http-equiv="Content-Security-Policy"')
    expect(doc).toContain('<body><div>Canvas</div></body></html>')
  })

  test('formats durations cleanly across sub-second and multi-second values', () => {
    expect(formatDurationMs(0, 'en-US')).toBe('-')
    expect(formatDurationMs(420, 'en-US')).toBe('420 ms')
    expect(formatDurationMs(2350, 'en-US')).toBe('2.4 s')
  })

  test('formats interval summary in hours when divisible by 60 and minutes otherwise', () => {
    const fakeT = (key: string, options?: Record<string, unknown>) =>
      key.replaceAll(/\{\{(\w+)\}\}/g, (_, k) => String(options?.[k] ?? ''))

    expect(formatIntervalSummary(360, fakeT)).toBe('Every 6h')
    expect(formatIntervalSummary(45, fakeT)).toBe('Every 45m')
  })

  test('computes retention urgency as expiration approaches', () => {
    const fakeT = (key: string, options?: Record<string, unknown>) =>
      key.replaceAll(/\{\{(\w+)\}\}/g, (_, k) => String(options?.[k] ?? ''))
    const now = Math.floor(Date.now() / 1000)

    expect(formatIQCheckRetention(now - 100, now + 1800, fakeT)).toEqual({
      label: 'Expiring soon',
      urgent: true,
    })
    expect(formatIQCheckRetention(now - 100, now + 4 * 3600, fakeT)).toEqual({
      label: 'Expires in 4h',
      urgent: true,
    })
    expect(formatIQCheckRetention(now - 100, now + 36 * 3600, fakeT)).toEqual({
      label: 'Expires in 2d',
      urgent: false,
    })
  })
})
