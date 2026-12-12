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
export const THEME_PRESETS = [
  {
    value: 'default',
    swatches: ['#11122e', '#9472ff'],
    supportsColorModes: false,
  },
  {
    value: 'liquid-glass',
    swatches: ['#edfffc', '#66adf9'],
    supportsColorModes: true,
  },
] as const

export type ThemePreset = (typeof THEME_PRESETS)[number]['value']
export const THEME_PRESET_VALUES: ReadonlySet<ThemePreset> = new Set(
  THEME_PRESETS.map((preset) => preset.value)
)
