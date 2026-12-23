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
  type PermissionCatalog,
  type AdminPermissionMatrix,
  normalizeAdminPermissions,
} from '@/lib/admin-permissions'
import { quotaUnitsToDollars } from '@/lib/format'
import { ROLE } from '@/lib/roles'

import { DEFAULT_GROUP } from '../constants'
import type { UserFormData, User, UserGroupChannelBindingsMap } from '../types'

// ============================================================================
// Form Schema
// ============================================================================

export const groupChannelItemSchema = z.object({
  channel_id: z.number().int().nonnegative(),
  weight: z.number().int().min(1).max(10000),
})

export type GroupChannelItem = z.infer<typeof groupChannelItemSchema>

export const groupChannelBindingRowSchema = z.object({
  group: z.string(),
  channels: z.array(groupChannelItemSchema),
})

export type GroupChannelBindingRow = z.infer<
  typeof groupChannelBindingRowSchema
>

export const userFormSchema = z.object({
  username: z.string().min(1, 'Username is required'),
  display_name: z.string().optional(),
  password: z.string().optional(),
  role: z.number().optional(),
  quota_dollars: z.number().min(0).optional(),
  group: z.string().optional(),
  remark: z.string().optional(),
  admin_permissions: z
    .record(z.string(), z.record(z.string(), z.boolean()))
    .optional(),
  group_channel_bindings: z.array(groupChannelBindingRowSchema).optional(),
})

export type UserFormValues = z.infer<typeof userFormSchema>

// ============================================================================
// Form Defaults
// ============================================================================

export const USER_FORM_DEFAULT_VALUES: UserFormValues = {
  username: '',
  display_name: '',
  password: '',
  role: 1, // Default to common user
  quota_dollars: 0,
  group: DEFAULT_GROUP,
  remark: '',
  // Filled against the backend catalog at render time; see UsersMutateDrawer.
  admin_permissions: {},
  group_channel_bindings: [],
}

// ============================================================================
// Form Data Transformation
// ============================================================================

/**
 * Transform form data to API payload
 */
export function transformFormDataToPayload(
  data: UserFormValues,
  userId?: number,
  catalog?: PermissionCatalog
): UserFormData & { id?: number } {
  const payload: UserFormData & { id?: number } = {
    username: data.username,
    display_name: data.display_name || data.username,
    password: data.password || undefined,
  }

  const role = userId === undefined ? data.role || 1 : (data.role ?? 0)

  // Only send the permission matrix when the target is an admin and the catalog
  // is available; without the catalog we cannot build a full matrix, so we omit
  // the field (the backend then leaves existing permissions untouched).
  if (role >= ROLE.ADMIN && catalog) {
    payload.admin_permissions = normalizeAdminPermissions(
      data.admin_permissions as AdminPermissionMatrix | undefined,
      catalog
    )
  }

  // For create: only send required fields
  if (userId === undefined) {
    payload.role = role
  } else {
    // For update: quota is adjusted atomically via /api/user/manage, not sent here
    payload.group = data.group
    payload.remark = data.remark || undefined
    payload.id = userId
    const bindings: UserGroupChannelBindingsMap = {}
    for (const row of data.group_channel_bindings ?? []) {
      const normalizedGroup = row.group.trim()
      if (!normalizedGroup) continue
      const items = row.channels
        .filter((item) => item.channel_id > 0)
        .map((item) => ({
          channel_id: item.channel_id,
          weight: Math.min(Math.max(Math.trunc(item.weight) || 1, 1), 10000),
        }))
      if (items.length > 0) {
        bindings[normalizedGroup] = items
      }
    }
    payload.group_channel_bindings = bindings
  }

  return payload
}

/**
 * Transform user data to form defaults. The admin permission matrix is passed
 * through as-is (the backend already returns a full matrix); it is filled against
 * the catalog at render time in UsersMutateDrawer.
 */
export function transformUserToFormDefaults(user: User): UserFormValues {
  const bindings: GroupChannelBindingRow[] = Object.entries(
    user.group_channel_bindings ?? {}
  )
    .map(([group, rawValue]) => {
      const normalizedGroup = group.trim()
      if (!normalizedGroup) return null
      const rawItems = Array.isArray(rawValue)
        ? rawValue
        : [{ channel_id: rawValue, weight: 1 }]
      const channels = rawItems
        .filter((item) => item.channel_id > 0)
        .map((item) => ({
          channel_id: item.channel_id,
          weight: Math.min(Math.max(Math.trunc(item.weight) || 1, 1), 10000),
        }))
      if (channels.length === 0) return null
      return { group: normalizedGroup, channels }
    })
    .filter((entry): entry is GroupChannelBindingRow => entry !== null)
    .sort((a, b) => a.group.localeCompare(b.group))

  return {
    username: user.username,
    display_name: user.display_name,
    password: '',
    role: user.role,
    quota_dollars: quotaUnitsToDollars(user.quota),
    group: user.group || DEFAULT_GROUP,
    remark: user.remark || '',
    admin_permissions: user.admin_permissions ?? {},
    group_channel_bindings: bindings,
  }
}
