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
import type { CardShopProduct } from '../types'

export const CARD_SHOP_BRIDGE_CHANNEL = 'new-api-card-shop-bridge'

export interface CardShopBridgeStatus {
  available: boolean
  version: string
  supportedHosts: string[]
}

export interface BridgeListProductsResult {
  ok: boolean
  products?: CardShopProduct[]
  sessionExpired?: boolean
  notLoggedIn?: boolean
  message?: string
}

export interface BridgeAddCardsResult {
  ok: boolean
  message?: string
  pushedCount?: number
  ambiguous?: boolean
  sessionExpired?: boolean
}

let requestSeq = 0

function normalizeOrigin(rawUrl: string): string {
  try {
    const parsed = new URL(rawUrl.trim())
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return ''
    return parsed.origin.toLowerCase()
  } catch {
    return ''
  }
}

export function isHostSupportedByBridge(
  baseUrl: string,
  supportedHosts: string[]
): boolean {
  const origin = normalizeOrigin(baseUrl)
  if (!origin) return false
  return supportedHosts.some((host) => normalizeOrigin(host) === origin)
}

function sendBridgeRequest<T>(
  action: string,
  payload: Record<string, unknown> | undefined,
  timeoutMs: number
): Promise<T | null> {
  if (typeof window === 'undefined') {
    return Promise.resolve(null)
  }

  requestSeq += 1
  const requestId = `csb-${Date.now()}-${requestSeq}`

  return new Promise<T | null>((resolve) => {
    let settled = false
    const finish = (value: T | null) => {
      if (settled) return
      settled = true
      window.clearTimeout(timer)
      window.removeEventListener('message', handleMessage)
      resolve(value)
    }

    const handleMessage = (event: MessageEvent) => {
      if (event.source !== window) return
      if (event.origin !== window.location.origin) return
      const data = event.data as Record<string, unknown> | null
      if (
        !data ||
        data.channel !== CARD_SHOP_BRIDGE_CHANNEL ||
        data.direction !== 'ext-to-page' ||
        data.type !== 'RESPONSE' ||
        data.requestId !== requestId
      ) {
        return
      }
      finish((data.response as T) ?? null)
    }

    const timer = window.setTimeout(() => finish(null), timeoutMs)
    window.addEventListener('message', handleMessage)
    window.postMessage(
      {
        channel: CARD_SHOP_BRIDGE_CHANNEL,
        direction: 'page-to-ext',
        requestId,
        action,
        payload,
      },
      window.location.origin
    )
  })
}

export async function pingCardShopBridge(): Promise<CardShopBridgeStatus> {
  if (typeof window === 'undefined') {
    return { available: false, version: '', supportedHosts: [] }
  }
  const hasMarker = Boolean(
    document.documentElement?.dataset?.newApiCardShopBridge
  )
  const res = await sendBridgeRequest<{
    ok?: boolean
    version?: string
    supportedHosts?: string[]
  }>('PING', undefined, hasMarker ? 600 : 120)

  if (!res?.ok) {
    return { available: false, version: '', supportedHosts: [] }
  }
  return {
    available: true,
    version: typeof res.version === 'string' ? res.version : '1.0.0',
    supportedHosts: Array.isArray(res.supportedHosts) ? res.supportedHosts : [],
  }
}

export async function bridgeListCardShopProducts(
  baseUrl: string
): Promise<BridgeListProductsResult> {
  const res = await sendBridgeRequest<BridgeListProductsResult>(
    'LIST_PRODUCTS',
    { baseUrl },
    26000
  )
  if (!res) {
    return {
      ok: false,
      message: 'Browser extension did not respond in time',
    }
  }
  return res
}

export async function bridgeAddCardShopCards(
  baseUrl: string,
  goodsId: number,
  codes: string[]
): Promise<BridgeAddCardsResult> {
  const res = await sendBridgeRequest<BridgeAddCardsResult>(
    'ADD_CARDS',
    { baseUrl, goodsId, codes },
    30000
  )
  if (!res) {
    return {
      ok: false,
      ambiguous: true,
      message: 'Browser extension timed out while pushing cards',
    }
  }
  return res
}
