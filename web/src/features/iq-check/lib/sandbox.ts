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
import { IQ_CHECK_RETENTION_SECONDS } from '../constants'

// Defense-in-depth CSP layered inside the opaque sandboxed iframe (sandbox="allow-scripts",
// no allow-same-origin). Blocks outbound fetch/XHR/WS/forms/nested frames/base hijacking
// while still allowing self-contained inline scripts, Canvas, SVG, and HTTPS static assets.
const SANDBOX_CSP_POLICY = [
  "default-src 'none'",
  "script-src 'unsafe-inline' 'unsafe-eval' https:",
  "style-src 'unsafe-inline' https:",
  'img-src data: blob: https:',
  'font-src data: https:',
  'media-src data: blob:',
  "connect-src 'none'",
  "frame-src 'none'",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'none'",
].join('; ')

const SANDBOX_CSP_META = `<meta http-equiv="Content-Security-Policy" content="${SANDBOX_CSP_POLICY}">`

export function buildSandboxedHtmlDoc(rawHtml: string): string {
  const html = rawHtml.trim()
  if (!html) {
    return `<!DOCTYPE html><html><head><meta charset="utf-8">${SANDBOX_CSP_META}</head><body></body></html>`
  }

  const headOpenMatch = /<head\b[^>]*>/i.exec(html)
  if (headOpenMatch) {
    const insertAt = headOpenMatch.index + headOpenMatch[0].length
    return `${html.slice(0, insertAt)}\n${SANDBOX_CSP_META}\n${html.slice(insertAt)}`
  }

  const htmlOpenMatch = /<html\b[^>]*>/i.exec(html)
  if (htmlOpenMatch) {
    const insertAt = htmlOpenMatch.index + htmlOpenMatch[0].length
    return `${html.slice(0, insertAt)}\n<head><meta charset="utf-8">${SANDBOX_CSP_META}</head>\n${html.slice(insertAt)}`
  }

  return `<!DOCTYPE html><html><head><meta charset="utf-8">${SANDBOX_CSP_META}</head><body>${html}</body></html>`
}

export function formatDurationMs(durationMs: number, locale?: string): string {
  if (!Number.isFinite(durationMs) || durationMs <= 0) {
    return '-'
  }
  if (durationMs < 1000) {
    return `${Math.round(durationMs)} ms`
  }
  const seconds = durationMs / 1000
  return `${seconds.toLocaleString(locale, {
    minimumFractionDigits: 1,
    maximumFractionDigits: 1,
  })} s`
}

export function formatIntervalSummary(
  intervalMinutes: number,
  t: (key: string, options?: Record<string, unknown>) => string
): string {
  if (intervalMinutes >= 60 && intervalMinutes % 60 === 0) {
    const hours = intervalMinutes / 60
    return t('Every {{hours}}h', { hours })
  }
  return t('Every {{minutes}}m', { minutes: intervalMinutes })
}

export function formatIQCheckRetention(
  createdAt: number,
  expiresAt: number | undefined,
  t: (key: string, options?: Record<string, unknown>) => string
): { label: string; urgent: boolean } {
  const target = expiresAt ?? createdAt + IQ_CHECK_RETENTION_SECONDS
  const remainingSec = target - Math.floor(Date.now() / 1000)
  if (remainingSec <= 3600) {
    return { label: t('Expiring soon'), urgent: true }
  }
  if (remainingSec < 86400) {
    const hours = Math.max(1, Math.ceil(remainingSec / 3600))
    return {
      label: t('Expires in {{hours}}h', { hours }),
      urgent: hours <= 6,
    }
  }
  const days = Math.max(1, Math.ceil(remainingSec / 86400))
  return {
    label: t('Expires in {{days}}d', { days }),
    urgent: false,
  }
}
