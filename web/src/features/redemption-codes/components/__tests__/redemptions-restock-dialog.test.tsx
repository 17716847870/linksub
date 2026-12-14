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
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { createInstance } from 'i18next'
import { I18nextProvider } from 'react-i18next'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { api } from '@/lib/api'

import {
  buildCardShopBookmarklet,
  buildRestockRedemptionName,
  parseCurlInput,
} from '../../lib'
import { RedemptionsProvider } from '../redemptions-provider'
import { RedemptionsRestockDialog } from '../redemptions-restock-dialog'

const i18n = createInstance()
await i18n.init({
  lng: 'en',
  resources: { en: { translation: {} } },
  initAsync: false,
})

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

describe('card-shop helpers', () => {
  it('extracts base URL, Merchant-Token, and Cookie from Yunmao cURL', () => {
    const parsed =
      parseCurlInput(`curl --url 'https://catfk.com/merchantApi/GoodsCardStorage/add' \\
      -H 'Merchant-Token: tok-999' \\
      -b 'https_waf_cookie=waf-1; merchant-token=tok-999'`)
    expect(parsed).toEqual({
      baseUrl: 'https://catfk.com',
      merchantToken: 'tok-999',
      cookie: 'https_waf_cookie=waf-1; merchant-token=tok-999',
    })
  })

  it('builds redemption code name and bookmarklet URL', () => {
    expect(buildRestockRedemptionName('云猫卡网', '10元')).toBe('云猫卡网10元')
    const url = buildCardShopBookmarklet('https://linksub.fun/', 3, 'sec-abc')
    expect(url.startsWith('javascript:')).toBe(true)
    expect(url).toContain('https://linksub.fun/api/card_shop_sync/3')
    expect(url).toContain('sec-abc')
  })
})

describe('RedemptionsRestockDialog', () => {
  it('shows live product stock, previews auto-generated name, and restocks on submit', async () => {
    let stockCount = 46
    vi.spyOn(api, 'get').mockImplementation(async (url) => {
      if (url === '/api/card_shop/') {
        return {
          data: {
            success: true,
            data: [
              {
                id: 1,
                name: '云猫卡网',
                type: 'yunmao',
                base_url: 'https://catfk.com',
                has_token: true,
                has_cookie: false,
                token_preview: '1c5a...c404',
                session_updated_time: 1797239617,
                created_time: 1797239000,
                updated_time: 1797239617,
              },
            ],
          },
        } as never
      }
      if (url === '/api/card_shop/1/products') {
        return {
          data: {
            success: true,
            data: {
              shop: { id: 1, name: '云猫卡网' },
              products: [
                {
                  id: 61526,
                  name: '10元',
                  price: 10,
                  stock_count: stockCount,
                  sell_count: 504,
                  status: 1,
                },
                {
                  id: 61529,
                  name: '50元',
                  price: 50,
                  stock_count: 32,
                  sell_count: 168,
                  status: 1,
                },
              ],
            },
          },
        } as never
      }
      return {
        data: {
          success: true,
          data: {
            shop_id: 1,
            shop_name: '云猫卡网',
            shop_type: 'yunmao',
            base_url: 'https://catfk.com',
            sync_secret: 'sync-secret-hex',
          },
        },
      } as never
    })

    const postSpy = vi.spyOn(api, 'post').mockImplementation(async () => {
      stockCount += 5
      return {
        data: {
          success: true,
          data: {
            name: '云猫卡网10元',
            count: 5,
            quota: 5_000_000,
            codes: ['c1', 'c2', 'c3', 'c4', 'c5'],
            upstream_message: '共 5 张卡密，成功添加 5 张卡密！',
          },
        },
      } as never
    })

    render(
      <I18nextProvider i18n={i18n}>
        <RedemptionsProvider>
          <RedemptionsRestockDialog open onOpenChange={() => {}} />
        </RedemptionsProvider>
      </I18nextProvider>
    )

    expect(await screen.findByText('46 left')).toBeInTheDocument()
    expect(screen.getByText('32 left')).toBeInTheDocument()
    expect(screen.getByText('云猫卡网10元')).toBeInTheDocument()
    expect(screen.getByText('Never expires')).toBeInTheDocument()

    const user = userEvent.setup()
    await user.click(screen.getByRole('button', { name: '5' }))
    await user.click(
      screen.getByRole('button', { name: /Generate & Restock to Card Shop/i })
    )

    await waitFor(() => {
      expect(postSpy).toHaveBeenCalledWith(
        '/api/card_shop/1/restock',
        expect.objectContaining({
          goods_id: 61526,
          goods_name: '10元',
          count: 5,
        }),
        expect.anything()
      )
    })

    expect(
      await screen.findByText('共 5 张卡密，成功添加 5 张卡密！')
    ).toBeInTheDocument()
    expect(await screen.findByText('51 left')).toBeInTheDocument()

    // Switch to Setup tab and verify draggable bookmarklet link & cURL extraction
    await user.click(screen.getByRole('tab', { name: /Shop & Login Setup/i }))
    const bookmarkLink = await screen.findByText(/Sync 云猫卡网 Login/i)
    await waitFor(() => {
      expect(bookmarkLink.getAttribute('href')).toContain('javascript:')
    })
  })
})
