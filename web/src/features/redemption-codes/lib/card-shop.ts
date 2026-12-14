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

export interface ParsedCurlInput {
  baseUrl: string
  merchantToken: string
  cookie: string
}

export function buildRestockRedemptionName(
  shopName: string,
  goodsName: string
): string {
  const combined = `${shopName.trim()}${goodsName.trim()}`
  if (!combined) return ''
  return [...combined].slice(0, 64).join('')
}

/**
 * Builds the browser Bookmarklet URL that extracts the logged-in Yunmao
 * merchant-token & JS-readable cookies on the shop page and pushes them to
 * this new-api instance via the per-shop sync secret.
 */
export function buildCardShopBookmarklet(
  apiOrigin: string,
  shopId: number,
  syncSecret: string
): string {
  const normalizedOrigin = apiOrigin.replace(/\/+$/, '')
  const endpoint = `${normalizedOrigin}/api/card_shop_sync/${Math.trunc(shopId)}`
  const script = `(()=>{const o=location.origin;const c=document.cookie||'';const m=c.match(/(?:^|;\\s*)(?:merchant-token|merchant_token)=([^;]+)/i);const s=localStorage.getItem('merchant-token')||localStorage.getItem('merchant_token')||sessionStorage.getItem('merchant-token')||'';const t=decodeURIComponent((m?m[1]:'')||s||'').trim();if(!t){alert('未检测到卡网登录 Token，请先登录卡网商家后台后再点击此书签');return;}fetch(${JSON.stringify(endpoint)},{method:'POST',headers:{'Content-Type':'text/plain'},body:JSON.stringify({sync_secret:${JSON.stringify(syncSecret)},merchant_token:t,cookie:c,origin:o})}).then(r=>r.json()).then(d=>{alert(d.success?(d.data&&d.data.verified?'✅ ':'⚠️ ')+(d.message||'同步成功'):'❌ 同步失败：'+(d.message||'未知错误'));}).catch(e=>{alert('❌ 同步请求失败：'+e.message+'，请复制 cURL 到 new-api 兜底更新');});})();`
  return `javascript:${script}`
}

function extractOrigin(raw: string): string {
  try {
    const parsed = new URL(raw.trim())
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return ''
    return parsed.origin
  } catch {
    return ''
  }
}

export function extractMerchantTokenFromCookie(cookie: string): string {
  for (const rawPart of cookie.split(';')) {
    const part = rawPart.trim()
    if (!part) continue
    const eqIdx = part.indexOf('=')
    if (eqIdx <= 0) continue
    const key = part.slice(0, eqIdx).trim().toLowerCase()
    if (key === 'merchant-token' || key === 'merchant_token') {
      return part.slice(eqIdx + 1).trim()
    }
  }
  return ''
}

function tokenizeShell(input: string): string[] {
  const tokens: string[] = []
  let current = ''
  let inSingle = false
  let inDouble = false
  let inToken = false

  for (let i = 0; i < input.length; i += 1) {
    const ch = input[i]
    if (inSingle) {
      if (ch === "'") {
        inSingle = false
      } else {
        current += ch
      }
      continue
    }
    if (inDouble) {
      if (ch === '\\' && i + 1 < input.length) {
        const next = input[i + 1]
        if (next === '"' || next === '\\' || next === '$' || next === '`') {
          current += next
          i += 1
          continue
        }
      }
      if (ch === '"') {
        inDouble = false
      } else {
        current += ch
      }
      continue
    }

    if (ch === '\\') {
      if (i + 1 < input.length) {
        const next = input[i + 1]
        if (next === '\n') {
          i += 1
          continue
        }
        if (next === '\r' && i + 2 < input.length && input[i + 2] === '\n') {
          i += 2
          continue
        }
        current += next
        inToken = true
        i += 1
      }
      continue
    }

    if (ch === "'") {
      inSingle = true
      inToken = true
      continue
    }
    if (ch === '"') {
      inDouble = true
      inToken = true
      continue
    }
    if (ch === ' ' || ch === '\t' || ch === '\n' || ch === '\r') {
      if (inToken) {
        tokens.push(current)
        current = ''
        inToken = false
      }
      continue
    }
    current += ch
    inToken = true
  }
  if (inToken) {
    tokens.push(current)
  }
  return tokens
}

export function parseCurlInput(curlCmd: string): ParsedCurlInput {
  const tokens = tokenizeShell(curlCmd)
  let baseUrl = ''
  let merchantToken = ''
  let cookie = ''

  for (let i = 0; i < tokens.length; i += 1) {
    const tok = tokens[i]
    if (tok === '--url' && i + 1 < tokens.length) {
      i += 1
      const origin = extractOrigin(tokens[i])
      if (origin) baseUrl = origin
    } else if (tok.startsWith('--url=')) {
      const origin = extractOrigin(tok.slice('--url='.length))
      if (origin) baseUrl = origin
    } else if ((tok === '-H' || tok === '--header') && i + 1 < tokens.length) {
      i += 1
      const colonIdx = tokens[i].indexOf(':')
      if (colonIdx <= 0) continue
      const headerName = tokens[i].slice(0, colonIdx).trim().toLowerCase()
      const headerVal = tokens[i].slice(colonIdx + 1).trim()
      if (
        (headerName === 'merchant-token' || headerName === 'merchant_token') &&
        headerVal
      ) {
        merchantToken = headerVal
      } else if (headerName === 'cookie' && headerVal) {
        cookie = headerVal
      } else if (headerName === 'origin' && !baseUrl) {
        const origin = extractOrigin(headerVal)
        if (origin) baseUrl = origin
      }
    } else if ((tok === '-b' || tok === '--cookie') && i + 1 < tokens.length) {
      i += 1
      const val = tokens[i].trim()
      if (val) cookie = val
    } else if (
      (tok.startsWith('http://') || tok.startsWith('https://')) &&
      !baseUrl
    ) {
      const origin = extractOrigin(tok)
      if (origin) baseUrl = origin
    }
  }

  if (!merchantToken && cookie) {
    merchantToken = extractMerchantTokenFromCookie(cookie)
  }

  return { baseUrl, merchantToken, cookie }
}
