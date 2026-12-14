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
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { createInstance } from 'i18next'
import { I18nextProvider } from 'react-i18next'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

import {
  arrayBufferToBase64,
  buildHtmlDocument,
  buildReactComponentCode,
  THREE_CDN_VERSION,
} from '../character-export'
import { GlassShowcase } from '../glass-showcase'

const i18n = createInstance()
await i18n.init({
  lng: 'en',
  resources: { en: { translation: {} } },
  initAsync: false,
})

beforeEach(() => {
  vi.stubGlobal('WebGL2RenderingContext', undefined)
  vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:mock-3d-export')
  vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {})
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {})
})

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

it('encodes multi-chunk binary buffers to Base64 without padding corruption', () => {
  // Exceeds the 32,766-byte chunk size with a non-multiple-of-3 tail.
  const bytes = new Uint8Array(40_001)
  for (let i = 0; i < bytes.length; i++) {
    bytes[i] = (i * 31) & 0xff
  }
  const encoded = arrayBufferToBase64(bytes.buffer)
  const decoded = atob(encoded)
  expect(decoded.length).toBe(bytes.length)
  expect(decoded.charCodeAt(0)).toBe(bytes[0])
  expect(decoded.charCodeAt(32_765)).toBe(bytes[32_765])
  expect(decoded.charCodeAt(32_766)).toBe(bytes[32_766])
  expect(decoded.charCodeAt(40_000)).toBe(bytes[40_000])
})

it('generates runnable standalone HTML and React code for single and all 4 characters', () => {
  const singleStandalone = buildHtmlDocument({
    scope: 'single',
    character: 'deepseek',
    background: 'transparent',
    embeddedModels: { deepseek: 'Z2xURg==' },
  })
  expect(singleStandalone).toContain(
    `three@${THREE_CDN_VERSION}/build/three.module.js`
  )
  expect(singleStandalone).toContain('EMBEDDED_GLB_BASE64')
  expect(singleStandalone).toContain('"deepseek":"Z2xURg=="')
  expect(singleStandalone).toContain('background: transparent;')
  expect(singleStandalone).not.toContain('data-character=')

  const allStandalone = buildHtmlDocument({
    scope: 'all',
    character: 'claude',
    background: 'dark',
    embeddedModels: {
      deepseek: 'YQ==',
      gpt: 'Yg==',
      claude: 'Yw==',
      gemini: 'ZA==',
    },
  })
  expect(allStandalone).toContain('data-character="deepseek"')
  expect(allStandalone).toContain('data-character="gpt"')
  expect(allStandalone).toContain('data-character="claude"')
  expect(allStandalone).toContain('data-character="gemini"')
  expect(allStandalone).toContain('aria-pressed="true"')

  const reactCode = buildReactComponentCode({
    scope: 'all',
    character: 'gemini',
  })
  expect(reactCode).toContain('export function Character3DShowcase')
  expect(reactCode).toContain("deepseek: { label: 'DeepSeek'")
  expect(reactCode).toContain("gemini: { label: 'Gemini'")
  expect(reactCode).toContain("props.initialCharacter ?? 'gemini'")
})

it('opens the export dialog from GlassShowcase and downloads a standalone HTML with embedded GLB', async () => {
  const fakeGlb = new Uint8Array([0x67, 0x6c, 0x54, 0x46, 0x02, 0x00]).buffer
  const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(
    new Response(fakeGlb, {
      status: 200,
      headers: { 'content-type': 'model/gltf-binary' },
    })
  )
  vi.stubGlobal('fetch', fetchMock)

  const user = userEvent.setup()
  render(
    <I18nextProvider i18n={i18n}>
      <GlassShowcase paused />
    </I18nextProvider>
  )

  await user.click(screen.getByRole('button', { name: 'GPT' }))
  await user.click(screen.getByRole('button', { name: 'Export Code' }))

  expect(await screen.findByText('Export 3D Character Code')).toBeVisible()

  // Switch to HTML Code tab and verify code preview references gpt.glb.
  await user.click(screen.getByRole('tab', { name: 'HTML Code' }))
  expect(await screen.findByText(/\.\/gpt\.glb/)).toBeVisible()

  // Switch back to Standalone HTML and trigger one-click download.
  await user.click(
    screen.getByRole('tab', { name: 'Standalone HTML (Ready to Run)' })
  )
  await user.click(
    screen.getByRole('button', {
      name: /Download Ready-to-Run HTML/i,
    })
  )

  await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1))
  expect(String(fetchMock.mock.calls[0][0])).toContain('gpt.glb')
  expect(URL.createObjectURL).toHaveBeenCalledTimes(1)
})
