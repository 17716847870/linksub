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
export const IQ_CHECK_RETENTION_DAYS = 2
export const IQ_CHECK_RETENTION_SECONDS = IQ_CHECK_RETENTION_DAYS * 24 * 3600
export const IQ_CHECK_DEFAULT_WINDOW_HOURS = 24
export const IQ_CHECK_MAX_WINDOW_HOURS = 48
export const IQ_CHECK_MIN_INTERVAL_MINUTES = 10
export const IQ_CHECK_MAX_INTERVAL_MINUTES = 10080
export const IQ_CHECK_DEFAULT_INTERVAL_MINUTES = 360
export const IQ_CHECK_PAGE_SIZE = 60

export const IQ_CHECK_INTERVAL_PRESETS = [
  { minutes: 60, labelKey: 'Every 1 hour' },
  { minutes: 180, labelKey: 'Every 3 hours' },
  { minutes: 360, labelKey: 'Every 6 hours' },
  { minutes: 720, labelKey: 'Every 12 hours' },
  { minutes: 1440, labelKey: 'Every 24 hours' },
] as const

export const IQ_CHECK_REASONING_EFFORT_OPTIONS = [
  { value: '__default__', effort: '', labelKey: 'Reasoning: Default' },
  { value: 'none', effort: 'none', labelKey: 'Reasoning: None' },
  { value: 'minimal', effort: 'minimal', labelKey: 'Reasoning: Minimal' },
  { value: 'low', effort: 'low', labelKey: 'Reasoning: Low' },
  { value: 'medium', effort: 'medium', labelKey: 'Reasoning: Medium' },
  { value: 'high', effort: 'high', labelKey: 'Reasoning: High' },
  { value: 'xhigh', effort: 'xhigh', labelKey: 'Reasoning: XHigh' },
  { value: 'max', effort: 'max', labelKey: 'Reasoning: Max' },
] as const

export const IQ_CHECK_EXAMPLE_PROMPT =
  'Create a single self-contained HTML page (inline CSS, SVG, and JS, no external links) that draws a detailed animated pelican riding a bicycle across a sunlit seaside boardwalk with spinning wheels, moving clouds, and ocean waves. Output only the HTML code.'
