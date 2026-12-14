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
import { api } from '@/lib/api'

import type {
  Redemption,
  ApiResponse,
  GetRedemptionsParams,
  GetRedemptionsResponse,
  SearchRedemptionsParams,
  RedemptionFormData,
  CardShopView,
  CardShopSyncConfig,
  CardShopProductsResponse,
  SaveCardShopPayload,
  CardShopRestockPayload,
  CardShopRestockResponse,
  CardShopPrepareRestockResponse,
  CardShopFinalizeRestockPayload,
} from './types'

// ============================================================================
// Redemption Code Management
// ============================================================================

// Get paginated redemption codes list
export async function getRedemptions(
  params: GetRedemptionsParams = {}
): Promise<GetRedemptionsResponse> {
  const { p = 1, page_size = 10 } = params
  const res = await api.get(`/api/redemption/?p=${p}&page_size=${page_size}`)
  return res.data
}

// Search redemption codes by keyword
export async function searchRedemptions(
  params: SearchRedemptionsParams
): Promise<GetRedemptionsResponse> {
  const { keyword = '', status = '', p = 1, page_size = 10 } = params
  const queryParams = new URLSearchParams()
  queryParams.set('keyword', keyword)
  if (status) queryParams.set('status', status)
  queryParams.set('p', String(p))
  queryParams.set('page_size', String(page_size))
  const res = await api.get(`/api/redemption/search?${queryParams.toString()}`)
  return res.data
}

// Get single redemption code by ID
export async function getRedemption(
  id: number
): Promise<ApiResponse<Redemption>> {
  const res = await api.get(`/api/redemption/${id}`)
  return res.data
}

// Create redemption code(s)
export async function createRedemption(
  data: RedemptionFormData
): Promise<ApiResponse<string[]>> {
  const res = await api.post('/api/redemption/', data)
  return res.data
}

// Update redemption code
export async function updateRedemption(
  data: RedemptionFormData & { id: number }
): Promise<ApiResponse<Redemption>> {
  const res = await api.put('/api/redemption/', data)
  return res.data
}

// Update redemption code status (enable/disable)
export async function updateRedemptionStatus(
  id: number,
  status: number
): Promise<ApiResponse<Redemption>> {
  const res = await api.put('/api/redemption/?status_only=true', { id, status })
  return res.data
}

// Delete a single redemption code
export async function deleteRedemption(id: number): Promise<ApiResponse> {
  const res = await api.delete(`/api/redemption/${id}/`)
  return res.data
}

// Delete invalid redemption codes (used, disabled, expired)
export async function deleteInvalidRedemptions(): Promise<ApiResponse<number>> {
  const res = await api.delete('/api/redemption/invalid')
  return res.data
}

export async function batchDeleteRedemptions(
  ids: number[]
): Promise<ApiResponse<number>> {
  const res = await api.post('/api/redemption/batch', { ids })
  return res.data
}

// ============================================================================
// Card Shop Restock API
// ============================================================================

export async function listCardShops(): Promise<ApiResponse<CardShopView[]>> {
  const res = await api.get('/api/card_shop/', { disableDuplicate: true })
  return res.data
}

export async function createCardShop(
  payload: SaveCardShopPayload
): Promise<ApiResponse<{ shop: CardShopView; sync_secret: string }>> {
  const res = await api.post('/api/card_shop/', payload, {
    skipBusinessError: true,
    skipErrorHandler: true,
  })
  return res.data
}

export async function updateCardShop(
  id: number,
  payload: SaveCardShopPayload
): Promise<ApiResponse<CardShopView>> {
  const res = await api.put(`/api/card_shop/${id}`, payload, {
    skipBusinessError: true,
    skipErrorHandler: true,
  })
  return res.data
}

export async function deleteCardShop(id: number): Promise<ApiResponse> {
  const res = await api.delete(`/api/card_shop/${id}`, {
    skipBusinessError: true,
    skipErrorHandler: true,
  })
  return res.data
}

export async function getCardShopSyncConfig(
  id: number
): Promise<ApiResponse<CardShopSyncConfig>> {
  const res = await api.get(`/api/card_shop/${id}/sync_config`, {
    disableDuplicate: true,
    skipBusinessError: true,
    skipErrorHandler: true,
  })
  return res.data
}

export async function rotateCardShopSyncSecret(
  id: number
): Promise<ApiResponse<{ shop_id: number; sync_secret: string }>> {
  const res = await api.post(`/api/card_shop/${id}/rotate_sync_secret`, null, {
    skipBusinessError: true,
    skipErrorHandler: true,
  })
  return res.data
}

export async function listCardShopProducts(
  id: number
): Promise<CardShopProductsResponse> {
  const res = await api.get(`/api/card_shop/${id}/products`, {
    disableDuplicate: true,
    skipBusinessError: true,
    skipErrorHandler: true,
  })
  return res.data
}

export async function restockCardShop(
  id: number,
  payload: CardShopRestockPayload
): Promise<CardShopRestockResponse> {
  const res = await api.post(`/api/card_shop/${id}/restock`, payload, {
    skipBusinessError: true,
    skipErrorHandler: true,
  })
  return res.data
}

export async function prepareCardShopRestock(
  id: number,
  payload: CardShopRestockPayload
): Promise<CardShopPrepareRestockResponse> {
  const res = await api.post(`/api/card_shop/${id}/prepare_restock`, payload, {
    skipBusinessError: true,
    skipErrorHandler: true,
  })
  return res.data
}

export async function finalizeCardShopRestock(
  id: number,
  payload: CardShopFinalizeRestockPayload
): Promise<ApiResponse<{ status: string; rolled_back?: number }>> {
  const res = await api.post(`/api/card_shop/${id}/finalize_restock`, payload, {
    skipBusinessError: true,
    skipErrorHandler: true,
  })
  return res.data
}
