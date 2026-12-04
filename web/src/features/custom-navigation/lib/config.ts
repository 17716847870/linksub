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
import { z } from 'zod'

export const customNavigationEntrySchema = z.object({
  group: z.enum(['general', 'personal']).optional(),
  id: z.string().regex(/^[a-zA-Z0-9_-]{1,64}$/),
  name: z
    .string()
    .trim()
    .min(1)
    .refine((value) => [...value].length <= 80),
  url: z
    .string()
    .max(2048)
    .refine((value) => {
      if (!/^https?:\/\//.test(value) || /[\\\s]/.test(value)) return false
      try {
        const url = new URL(value)
        return Boolean(url.hostname) && !url.username && !url.password
      } catch {
        return false
      }
    }),
})

export type CustomNavigationEntry = z.infer<typeof customNavigationEntrySchema>

export function parseCustomNavigation(value: unknown): CustomNavigationEntry[] {
  if (typeof value !== 'string' || !value) return []
  try {
    const entries: unknown = JSON.parse(value)
    if (!Array.isArray(entries) || entries.length > 50) return []
    const seen = new Set<string>()
    return entries.flatMap((entry) => {
      const result = customNavigationEntrySchema.safeParse(entry)
      if (!result.success || seen.has(result.data.id)) return []
      seen.add(result.data.id)
      return [result.data]
    })
  } catch {
    return []
  }
}
