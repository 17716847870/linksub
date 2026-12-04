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

import { customNavigationEntrySchema } from '@/features/custom-navigation/lib/config'

function walletButtonSchema(t: (key: string) => string) {
  return z
    .object({
      id: customNavigationEntrySchema.shape.id,
      name: z
        .string()
        .trim()
        .min(1, t('Button text must contain 1 to 80 characters'))
        .refine(
          (name) => [...name].length <= 80,
          t('Button text must contain 1 to 80 characters')
        ),
      target: z.enum(['external', 'internal'], {
        error: t('Choose an external link or an internal page'),
      }),
      url: z.string().trim(),
    })
    .superRefine((button, ctx) => {
      if (button.target === 'external') {
        if (
          !customNavigationEntrySchema.shape.url.safeParse(button.url).success
        ) {
          ctx.addIssue({
            code: 'custom',
            path: ['url'],
            message: t(
              'Enter an HTTP or HTTPS URL without embedded credentials (up to 2048 characters)'
            ),
          })
        }
        return
      }
      if (
        !button.url.startsWith('/') ||
        button.url.startsWith('//') ||
        /[\\\s\p{Cc}]/u.test(button.url) ||
        button.url.length > 2048
      ) {
        ctx.addIssue({
          code: 'custom',
          path: ['url'],
          message: t('Choose a valid internal page'),
        })
      }
    })
}

const entrySchema = walletButtonSchema((key) => key)
export type WalletButton = z.infer<typeof entrySchema>

export function createWalletButtonsSchema(t: (key: string) => string) {
  return z.object({
    entries: z
      .array(walletButtonSchema(t))
      .max(20, t('Wallet supports up to 20 custom buttons'))
      .refine(
        (entries) =>
          new Set(entries.map((entry) => entry.id)).size === entries.length,
        t('Button IDs must be unique letters, numbers, underscores or hyphens')
      ),
  })
}

export function parseWalletButtons(value: unknown): WalletButton[] {
  if (typeof value !== 'string' || !value) return []
  try {
    const entries: unknown = JSON.parse(value)
    if (!Array.isArray(entries) || entries.length > 20) return []
    const seen = new Set<string>()
    return entries.flatMap((entry) => {
      const parsed = entrySchema.safeParse(entry)
      if (!parsed.success || seen.has(parsed.data.id)) return []
      seen.add(parsed.data.id)
      return [parsed.data]
    })
  } catch {
    return []
  }
}
