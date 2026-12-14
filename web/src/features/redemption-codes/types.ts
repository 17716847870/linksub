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

// ============================================================================
// Redemption Schema & Types
// ============================================================================

export const redemptionSchema = z.object({
  id: z.number(),
  user_id: z.number(),
  name: z.string(),
  key: z.string(),
  status: z.number(), // 1: enabled, 2: disabled, 3: used
  quota: z.number(),
  created_time: z.number(),
  redeemed_time: z.number(),
  expired_time: z.number(), // 0 for never expires
  used_user_id: z.number(),
})

export type Redemption = z.infer<typeof redemptionSchema>

// ============================================================================
// API Request/Response Types
// ============================================================================

export interface ApiResponse<T = unknown> {
  success: boolean
  message?: string
  data?: T
}

export interface GetRedemptionsParams {
  p?: number
  page_size?: number
}

export interface GetRedemptionsResponse {
  success: boolean
  message?: string
  data?: {
    items: Redemption[]
    total: number
    page: number
    page_size: number
  }
}

export interface SearchRedemptionsParams {
  keyword?: string
  status?: string
  p?: number
  page_size?: number
}

export interface RedemptionFormData {
  id?: number
  name: string
  quota: number
  expired_time: number
  count?: number // Only for create
  status?: number // Only for status update
}

// ============================================================================
// Card Shop Restock Types
// ============================================================================

export type CardShopType = 'yunmao' | 'liandong'

export interface CardShopView {
  id: number
  name: string
  type: CardShopType | string
  base_url: string
  has_token: boolean
  has_cookie: boolean
  token_preview: string
  session_updated_time: number
  created_time: number
  updated_time: number
}

export interface CardShopSyncConfig {
  shop_id: number
  shop_name: string
  shop_type: string
  base_url: string
  sync_secret: string
}

export interface CardShopProduct {
  id: number
  name: string
  price: number
  stock_count: number
  sell_count: number
  status: number
  link?: string
}

export interface SaveCardShopPayload {
  name: string
  type?: CardShopType
  base_url?: string
  merchant_token?: string
  cookie?: string
  curl_command?: string
}

export interface CardShopRestockPayload {
  goods_id: number
  goods_name: string
  quota: number
  count: number
}

export interface CardShopRestockResponse {
  success: boolean
  message?: string
  session_expired?: boolean
  data?: {
    name: string
    count: number
    quota: number
    codes: string[]
    upstream_message?: string
    ambiguous?: boolean
  }
}

export interface CardShopPrepareRestockResponse {
  success: boolean
  message?: string
  data?: {
    name: string
    count: number
    quota: number
    codes: string[]
    batch_token: string
  }
}

export interface CardShopFinalizeRestockPayload {
  batch_token: string
  status: 'succeeded' | 'rollback' | 'ambiguous'
  upstream_message?: string
}

export interface CardShopProductsResponse {
  success: boolean
  message?: string
  session_expired?: boolean
  data?: {
    shop: CardShopView
    products: CardShopProduct[]
  }
}

// ============================================================================
// Dialog Types
// ============================================================================

export type RedemptionsDialogType =
  | 'create'
  | 'update'
  | 'delete'
  | 'view'
  | 'restock'
