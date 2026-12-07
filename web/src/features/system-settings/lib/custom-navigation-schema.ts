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

import {
  customNavigationIdSchema,
  isSelfCustomNavigationUrl,
  isValidExternalNavigationUrl,
  isValidInternalNavigationUrl,
} from '@/features/custom-navigation/lib/config'

export function createCustomNavigationSchema(t: (key: string) => string) {
  return z.object({
    entries: z
      .array(
        z
          .object({
            group: z.enum(['general', 'personal']).optional(),
            id: customNavigationIdSchema,
            name: z
              .string()
              .trim()
              .min(1, t('Navigation name must contain 1 to 80 characters'))
              .refine(
                (value) => [...value].length <= 80,
                t('Navigation name must contain 1 to 80 characters')
              ),
            target: z
              .enum(['external', 'internal'], {
                error: t('Choose an external link or an internal page'),
              })
              .optional(),
            url: z.string().trim(),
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
                  message: t('Choose a valid internal page'),
                })
              }
              return
            }
            if (!isValidExternalNavigationUrl(entry.url)) {
              ctx.addIssue({
                code: 'custom',
                path: ['url'],
                message: t(
                  'Enter an HTTP or HTTPS URL without embedded credentials (up to 2048 characters)'
                ),
              })
            }
          })
      )
      .max(50, t('Custom navigation supports up to 50 entries')),
  })
}
