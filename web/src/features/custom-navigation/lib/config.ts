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

export const customNavigationIdSchema = z
  .string()
  .regex(/^[a-zA-Z0-9_-]{1,64}$/)

export function isValidExternalNavigationUrl(value: string): boolean {
  if (
    value.length > 2048 ||
    !/^https?:\/\//.test(value) ||
    /[\\\s]/.test(value)
  ) {
    return false
  }
  try {
    const url = new URL(value)
    return Boolean(url.hostname) && !url.username && !url.password
  } catch {
    return false
  }
}

export function isValidInternalNavigationUrl(value: string): boolean {
  return (
    value.startsWith('/') &&
    !value.startsWith('//') &&
    !/[\\\s\p{Cc}]/u.test(value) &&
    value.length <= 2048
  )
}

export function isSelfCustomNavigationUrl(value: string, id: string): boolean {
  try {
    const pathname = new URL(value, 'http://localhost').pathname.replace(
      /\/+$/,
      ''
    )
    return pathname === `/custom/${id}`
  } catch {
    return false
  }
}

export function toInternalRouterLink(rawUrl: string): {
  to: string
  search?: Record<string, string>
  hash?: string
} {
  if (!rawUrl.includes('?') && !rawUrl.includes('#')) {
    return { to: rawUrl }
  }
  const parsed = new URL(rawUrl, 'http://localhost')
  const searchEntries = [...parsed.searchParams.entries()]
  const search =
    searchEntries.length > 0 ? Object.fromEntries(searchEntries) : undefined
  const hash = parsed.hash ? parsed.hash.slice(1) : undefined
  return {
    to: parsed.pathname,
    ...(search ? { search } : {}),
    ...(hash ? { hash } : {}),
  }
}

export const customNavigationEntrySchema = z
  .object({
    group: z.enum(['general', 'personal']).optional(),
    id: customNavigationIdSchema,
    name: z
      .string()
      .trim()
      .min(1)
      .refine((value) => [...value].length <= 80),
    target: z.enum(['external', 'internal']).optional(),
    url: z.string().trim().max(2048),
  })
  .superRefine((entry, ctx) => {
    if (entry.target === 'internal') {
      if (
        !isValidInternalNavigationUrl(entry.url) ||
        isSelfCustomNavigationUrl(entry.url, entry.id)
      ) {
        ctx.addIssue({
          code: 'custom',
          path: ['url'],
        })
      }
      return
    }
    if (!isValidExternalNavigationUrl(entry.url)) {
      ctx.addIssue({
        code: 'custom',
        path: ['url'],
      })
    }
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
