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
import {
  AlertTriangle,
  CheckCircle2,
  ExternalLink,
  Loader2,
  PackagePlus,
  RefreshCw,
  Settings2,
  Store,
} from 'lucide-react'
import {
  type FormEvent,
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
} from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { CopyButton } from '@/components/copy-button'
import { Dialog } from '@/components/dialog'
import { StatusBadge } from '@/components/status-badge'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import {
  formatQuotaWithCurrency,
  getCurrencyDisplay,
  getCurrencyLabel,
} from '@/lib/currency'
import { getEditableQuotaStep, parseQuotaFromDollars } from '@/lib/format'
import { handleServerError } from '@/lib/handle-server-error'
import { cn } from '@/lib/utils'

import {
  finalizeCardShopRestock,
  listCardShopProducts,
  listCardShops,
  prepareCardShopRestock,
  restockCardShop,
} from '../api'
import {
  bridgeAddCardShopCards,
  bridgeListCardShopProducts,
  buildRestockRedemptionName,
  CARD_SHOP_BRIDGE_CHANNEL,
  type CardShopBridgeStatus,
  isHostSupportedByBridge,
  pingCardShopBridge,
} from '../lib'
import type { CardShopProduct, CardShopView } from '../types'
import { CardShopSetupPanel } from './card-shop-setup-panel'
import { useRedemptions } from './redemptions-provider'

type RedemptionsRestockDialogProps = {
  open: boolean
  onOpenChange: (open: boolean) => void
}

const COUNT_PRESETS = [1, 5, 10, 20, 50, 100] as const

function getStockBadgeVariant(stock: number): 'success' | 'warning' | 'danger' {
  if (stock <= 0) return 'danger'
  if (stock < 10) return 'warning'
  return 'success'
}

export function RedemptionsRestockDialog(props: RedemptionsRestockDialogProps) {
  const { t } = useTranslation()
  const { triggerRefresh } = useRedemptions()
  const idPrefix = useId()

  const [activeTab, setActiveTab] = useState<'restock' | 'setup'>('restock')
  const [shops, setShops] = useState<CardShopView[]>([])
  const [selectedShopId, setSelectedShopId] = useState<number | null>(null)
  const [isLoadingShops, setIsLoadingShops] = useState(false)

  const [products, setProducts] = useState<CardShopProduct[]>([])
  const [selectedGoodsId, setSelectedGoodsId] = useState<number | null>(null)
  const [isLoadingProducts, setIsLoadingProducts] = useState(false)
  const [productsError, setProductsError] = useState<string | null>(null)
  const [sessionExpired, setSessionExpired] = useState(false)
  const [bridgeStatus, setBridgeStatus] = useState<CardShopBridgeStatus>({
    available: false,
    version: '',
    supportedHosts: [],
  })
  const [bridgeChecked, setBridgeChecked] = useState(false)
  const [activeTransport, setActiveTransport] = useState<
    'extension' | 'server' | null
  >(null)

  const [amountInput, setAmountInput] = useState('10')
  const [countInput, setCountInput] = useState('10')
  const lastAutoFilledProductKeyRef = useRef<string | null>(null)
  const [isRestocking, setIsRestocking] = useState(false)
  const [lastResult, setLastResult] = useState<{
    kind: 'success' | 'ambiguous'
    message: string
    name: string
    codes: string[]
  } | null>(null)

  const selectedShop =
    shops.find((s) => s.id === selectedShopId) ?? shops[0] ?? null
  const selectedProduct = products.find((p) => p.id === selectedGoodsId) ?? null

  const applyLoadedProducts = useCallback((nextProducts: CardShopProduct[]) => {
    setProducts(nextProducts)
    setSelectedGoodsId((prev) => {
      if (prev && nextProducts.some((p) => p.id === prev)) {
        return prev
      }
      return nextProducts[0]?.id ?? null
    })
  }, [])

  const loadProducts = useCallback(
    async (shop: CardShopView, statusOverride?: CardShopBridgeStatus) => {
      const currentBridge = statusOverride ?? bridgeStatus
      const canUseBridge =
        currentBridge.available &&
        isHostSupportedByBridge(shop.base_url, currentBridge.supportedHosts)

      setIsLoadingProducts(true)
      setProductsError(null)
      setSessionExpired(false)
      try {
        if (canUseBridge) {
          const extRes = await bridgeListCardShopProducts(shop.base_url)
          if (extRes.ok && Array.isArray(extRes.products)) {
            setActiveTransport('extension')
            applyLoadedProducts(extRes.products)
            return
          }
          // If the local browser is not logged in yet, fall back to server session when available.
          if (extRes.notLoggedIn && (shop.has_token || shop.has_cookie)) {
            const serverRes = await listCardShopProducts(shop.id)
            if (serverRes.success && serverRes.data) {
              setActiveTransport('server')
              applyLoadedProducts(serverRes.data.products || [])
              return
            }
          }
          setActiveTransport('extension')
          setProducts([])
          setProductsError(extRes.message || t('Failed to fetch products'))
          setSessionExpired(Boolean(extRes.sessionExpired))
          return
        }

        setActiveTransport('server')
        if (!shop.has_token && !shop.has_cookie) {
          setProducts([])
          setSelectedGoodsId(null)
          setProductsError(t('Card shop login session is not configured'))
          setSessionExpired(true)
          return
        }

        const res = await listCardShopProducts(shop.id)
        if (!res.success || !res.data) {
          setProducts([])
          setProductsError(res.message || t('Failed to fetch products'))
          setSessionExpired(Boolean(res.session_expired))
          return
        }
        applyLoadedProducts(res.data.products || [])
      } catch (error: unknown) {
        setProducts([])
        setProductsError(
          error instanceof Error ? error.message : t('Failed to fetch products')
        )
      } finally {
        setIsLoadingProducts(false)
      }
    },
    [applyLoadedProducts, bridgeStatus, t]
  )

  const loadShops = useCallback(
    async (preferredShopId?: number | null) => {
      setIsLoadingShops(true)
      try {
        const res = await listCardShops()
        const items = res.success && res.data ? res.data : []
        setShops(items)

        let nextId: number | null = null
        if (
          preferredShopId &&
          items.some((shop) => shop.id === preferredShopId)
        ) {
          nextId = preferredShopId
        } else if (
          selectedShopId &&
          items.some((shop) => shop.id === selectedShopId)
        ) {
          nextId = selectedShopId
        } else {
          nextId = items[0]?.id ?? null
        }

        setSelectedShopId(nextId)
        if (!nextId) {
          setProducts([])
          setSelectedGoodsId(null)
        }
      } catch (error: unknown) {
        handleServerError(error, t('Failed to load card shops'))
      } finally {
        setIsLoadingShops(false)
      }
    },
    [selectedShopId, t]
  )

  useEffect(() => {
    if (!props.open) {
      setLastResult(null)
      setProductsError(null)
      setBridgeChecked(false)
      lastAutoFilledProductKeyRef.current = null
      return
    }
    let cancelled = false
    void pingCardShopBridge().then((status) => {
      if (cancelled) return
      setBridgeStatus(status)
      setBridgeChecked(true)
    })

    const handleBridgeReady = (event: MessageEvent) => {
      if (event.source !== window) return
      if (event.origin !== window.location.origin) return
      const data = event.data as Record<string, unknown> | null
      if (
        !data ||
        data.channel !== CARD_SHOP_BRIDGE_CHANNEL ||
        data.direction !== 'ext-to-page' ||
        data.type !== 'READY'
      ) {
        return
      }
      setBridgeStatus({
        available: true,
        version: typeof data.version === 'string' ? data.version : '1.0.0',
        supportedHosts: Array.isArray(data.supportedHosts)
          ? (data.supportedHosts as string[])
          : [],
      })
      setBridgeChecked(true)
    }

    window.addEventListener('message', handleBridgeReady)
    void loadShops()

    return () => {
      cancelled = true
      window.removeEventListener('message', handleBridgeReady)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [props.open])

  useEffect(() => {
    if (!props.open || activeTab !== 'restock' || !bridgeChecked) return
    if (!selectedShop) return
    void loadProducts(selectedShop)
  }, [props.open, activeTab, bridgeChecked, selectedShop, loadProducts])

  const { meta: currencyMeta } = getCurrencyDisplay()
  const currencyLabel = getCurrencyLabel()
  const tokensOnly = currencyMeta.kind === 'tokens'
  const quotaStep = getEditableQuotaStep()

  useEffect(() => {
    if (!selectedShop || !selectedProduct) return
    const key = `${selectedShop.id}:${selectedProduct.id}`
    if (lastAutoFilledProductKeyRef.current === key) return
    lastAutoFilledProductKeyRef.current = key
    if (
      !tokensOnly &&
      Number.isFinite(selectedProduct.price) &&
      selectedProduct.price > 0
    ) {
      setAmountInput(String(selectedProduct.price))
    }
  }, [selectedShop, selectedProduct, tokensOnly])

  const parsedAmount = Number.parseFloat(amountInput)
  const parsedCount = Number.parseInt(countInput, 10)
  const validAmount = Number.isFinite(parsedAmount) && parsedAmount > 0
  const validCount =
    Number.isInteger(parsedCount) && parsedCount >= 1 && parsedCount <= 100
  const computedQuota = validAmount ? parseQuotaFromDollars(parsedAmount) : 0
  const previewName =
    selectedShop && selectedProduct
      ? buildRestockRedemptionName(selectedShop.name, selectedProduct.name)
      : ''

  const handleSubmitRestock = async (e: FormEvent) => {
    e.preventDefault()
    if (!selectedShop) {
      toast.error(t('Please add and select a card shop first'))
      setActiveTab('setup')
      return
    }
    if (!selectedProduct) {
      toast.error(t('Please select a product to restock'))
      return
    }
    if (!validAmount || computedQuota <= 0) {
      toast.error(t('Please enter a valid positive amount'))
      return
    }
    if (!validCount) {
      toast.error(t('Restock count must be between 1 and 100'))
      return
    }

    setIsRestocking(true)
    setLastResult(null)
    try {
      const useExtension =
        activeTransport === 'extension' &&
        bridgeStatus.available &&
        isHostSupportedByBridge(
          selectedShop.base_url,
          bridgeStatus.supportedHosts
        )

      if (useExtension) {
        const prep = await prepareCardShopRestock(selectedShop.id, {
          goods_id: selectedProduct.id,
          goods_name: selectedProduct.name,
          quota: computedQuota,
          count: parsedCount,
        })
        if (!prep.success || !prep.data) {
          handleServerError(prep, t('Failed to restock card shop'))
          return
        }

        const pushRes = await bridgeAddCardShopCards(
          selectedShop.base_url,
          selectedProduct.id,
          prep.data.codes
        )

        if (pushRes.ok) {
          void finalizeCardShopRestock(selectedShop.id, {
            batch_token: prep.data.batch_token,
            status: 'succeeded',
            upstream_message: pushRes.message,
          }).catch(() => {})
          const msg =
            pushRes.message ||
            t('Successfully restocked {{count}} code(s)', {
              count: prep.data.count,
            })
          toast.success(msg)
          setLastResult({
            kind: 'success',
            message: msg,
            name: prep.data.name,
            codes: prep.data.codes,
          })
          triggerRefresh()
          void loadProducts(selectedShop)
          return
        }

        if (pushRes.ambiguous) {
          void finalizeCardShopRestock(selectedShop.id, {
            batch_token: prep.data.batch_token,
            status: 'ambiguous',
          }).catch(() => {})
          setLastResult({
            kind: 'ambiguous',
            message:
              pushRes.message ||
              t(
                'Network error occurred while pushing cards. Generated codes have been kept below so none are lost.'
              ),
            name: prep.data.name,
            codes: prep.data.codes,
          })
          triggerRefresh()
          return
        }

        await finalizeCardShopRestock(selectedShop.id, {
          batch_token: prep.data.batch_token,
          status: 'rollback',
        }).catch(() => {})
        if (pushRes.sessionExpired) {
          setSessionExpired(true)
          setProductsError(
            pushRes.message || t('Card shop login session expired')
          )
        }
        toast.error(pushRes.message || t('Failed to restock card shop'))
        return
      }

      const res = await restockCardShop(selectedShop.id, {
        goods_id: selectedProduct.id,
        goods_name: selectedProduct.name,
        quota: computedQuota,
        count: parsedCount,
      })

      if (res.success && res.data) {
        const msg =
          res.data.upstream_message ||
          t('Successfully restocked {{count}} code(s)', {
            count: res.data.count,
          })
        toast.success(msg)
        setLastResult({
          kind: 'success',
          message: msg,
          name: res.data.name,
          codes: res.data.codes,
        })
        triggerRefresh()
        void loadProducts(selectedShop)
        return
      }

      if (res.data?.ambiguous && res.data.codes?.length) {
        setLastResult({
          kind: 'ambiguous',
          message:
            res.message ||
            t(
              'Network error occurred while pushing cards. Generated codes have been kept below so none are lost.'
            ),
          name: res.data.name,
          codes: res.data.codes,
        })
        triggerRefresh()
        return
      }

      if (res.session_expired) {
        setSessionExpired(true)
        setProductsError(res.message || t('Card shop login session expired'))
      }
      handleServerError(res, t('Failed to restock card shop'))
    } catch (error: unknown) {
      handleServerError(error, t('Failed to restock card shop'))
    } finally {
      setIsRestocking(false)
    }
  }

  const renderProductsSection = () => {
    if (isLoadingProducts) {
      return (
        <div className='text-muted-foreground flex items-center justify-center gap-2 rounded-lg border py-6 text-sm'>
          <Loader2 className='h-4 w-4 animate-spin' />
          {t('Loading live stock...')}
        </div>
      )
    }

    if (productsError) {
      return (
        <Alert variant='destructive'>
          <AlertTriangle className='h-4 w-4' />
          <AlertTitle>
            {sessionExpired
              ? t('Login session required or expired')
              : t('Failed to load products')}
          </AlertTitle>
          <AlertDescription className='mt-1 flex flex-wrap items-center justify-between gap-2'>
            <span>{productsError}</span>
            <div className='flex flex-wrap items-center gap-1.5'>
              {activeTransport === 'extension' && selectedShop ? (
                <Button
                  type='button'
                  size='sm'
                  variant='outline'
                  onClick={() =>
                    window.open(
                      `${selectedShop.base_url.replace(/\/+$/, '')}/merchant`,
                      '_blank',
                      'noopener,noreferrer'
                    )
                  }
                >
                  <ExternalLink className='h-3.5 w-3.5' />
                  {t('Open Card Shop Login')}
                </Button>
              ) : (
                <Button
                  type='button'
                  size='sm'
                  variant='outline'
                  onClick={() => setActiveTab('setup')}
                >
                  {t('Go to Sync Login')}
                </Button>
              )}
            </div>
          </AlertDescription>
        </Alert>
      )
    }

    if (products.length === 0) {
      return (
        <div className='text-muted-foreground rounded-lg border py-6 text-center text-xs'>
          {t('No card products found in this shop')}
        </div>
      )
    }

    return (
      <div
        role='radiogroup'
        aria-label={t('Select Product & Current Stock')}
        className='grid max-h-56 grid-cols-2 gap-2 overflow-y-auto p-0.5 sm:grid-cols-3'
      >
        {products.map((product) => {
          const isSelected = selectedGoodsId === product.id
          return (
            <button
              key={product.id}
              type='button'
              role='radio'
              aria-checked={isSelected}
              onClick={() => setSelectedGoodsId(product.id)}
              className={cn(
                'flex flex-col gap-1.5 rounded-lg border p-2.5 text-left transition-all',
                isSelected
                  ? 'border-primary bg-primary/[0.06] ring-primary/30 ring-2'
                  : 'hover:bg-muted/50'
              )}
            >
              <div className='flex items-center justify-between gap-1.5'>
                <span className='min-w-0 truncate text-sm font-semibold'>
                  {product.name}
                </span>
                <span className='text-muted-foreground shrink-0 text-xs tabular-nums'>
                  ¥{product.price}
                </span>
              </div>
              <div className='flex items-center justify-between gap-1.5'>
                <div className='flex items-center gap-1'>
                  <StatusBadge
                    label={t('{{count}} left', {
                      count: product.stock_count,
                    })}
                    variant={getStockBadgeVariant(product.stock_count)}
                    size='sm'
                    copyable={false}
                  />
                  {product.status !== 1 && (
                    <StatusBadge
                      label={t('Off-shelf')}
                      variant='neutral'
                      size='sm'
                      copyable={false}
                    />
                  )}
                </div>
                <span className='text-muted-foreground text-[11px] tabular-nums'>
                  {t('Sold {{count}}', {
                    count: product.sell_count,
                  })}
                </span>
              </div>
            </button>
          )
        })}
      </div>
    )
  }

  const renderRestockTabContent = () => {
    if (isLoadingShops && shops.length === 0) {
      return (
        <div className='text-muted-foreground flex items-center justify-center gap-2 py-8 text-sm'>
          <Loader2 className='h-4 w-4 animate-spin' />
          {t('Loading...')}
        </div>
      )
    }

    if (shops.length === 0) {
      return (
        <div className='bg-muted/30 flex flex-col items-center gap-3 rounded-lg border border-dashed p-6 text-center'>
          <Store className='text-muted-foreground h-8 w-8' aria-hidden='true' />
          <div className='space-y-1'>
            <p className='text-sm font-medium'>
              {t('No card shop configured yet')}
            </p>
            <p className='text-muted-foreground text-xs'>
              {t(
                'Add your Yunmao or Liandong card shop and sync your login session to start one-click restocking.'
              )}
            </p>
          </div>
          <Button type='button' size='sm' onClick={() => setActiveTab('setup')}>
            {t('Add Card Shop Now')}
          </Button>
        </div>
      )
    }

    return (
      <form onSubmit={handleSubmitRestock} className='space-y-4'>
        {/* Step 1: Card Shop Selection */}
        <div className='flex flex-wrap items-end gap-2'>
          <div className='min-w-[200px] flex-1 space-y-1.5'>
            <Label htmlFor={`${idPrefix}-shop-select`}>{t('Card Shop')}</Label>
            <Select
              value={selectedShop ? String(selectedShop.id) : ''}
              onValueChange={(val) => {
                if (!val) return
                setSelectedShopId(Number(val))
                setSelectedGoodsId(null)
                setLastResult(null)
              }}
            >
              <SelectTrigger id={`${idPrefix}-shop-select`}>
                <SelectValue placeholder={t('Select a card shop')}>
                  {selectedShop ? selectedShop.name : undefined}
                </SelectValue>
              </SelectTrigger>
              <SelectContent>
                {shops.map((shop) => (
                  <SelectItem key={shop.id} value={String(shop.id)}>
                    {shop.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          <Button
            type='button'
            variant='outline'
            size='sm'
            disabled={!selectedShop || isLoadingProducts}
            onClick={() => {
              if (!selectedShop) return
              void (async () => {
                const freshStatus = bridgeStatus.available
                  ? bridgeStatus
                  : await pingCardShopBridge()
                if (freshStatus.available && !bridgeStatus.available) {
                  setBridgeStatus(freshStatus)
                }
                await loadProducts(selectedShop, freshStatus)
              })()
            }}
          >
            <RefreshCw
              className={cn('h-3.5 w-3.5', isLoadingProducts && 'animate-spin')}
            />
            {t('Refresh Stock')}
          </Button>

          <Button
            type='button'
            variant='ghost'
            size='sm'
            onClick={() => setActiveTab('setup')}
          >
            <Settings2 className='h-3.5 w-3.5' />
            {t('Shop Setup')}
          </Button>
        </div>

        {/* Step 2: Live Product & Stock Picker */}
        <div className='space-y-2'>
          <div className='flex items-center justify-between gap-2'>
            <div className='flex items-center gap-2'>
              <Label>{t('Select Product & Current Stock')}</Label>
              {activeTransport === 'extension' && (
                <StatusBadge
                  label={t('Local Extension')}
                  variant='success'
                  size='sm'
                  copyable={false}
                />
              )}
            </div>
            {products.length > 0 && (
              <span className='text-muted-foreground text-xs'>
                {t('{{count}} products', { count: products.length })}
              </span>
            )}
          </div>
          {renderProductsSection()}
        </div>

        {/* Step 3: Amount & Count */}
        <div className='grid grid-cols-1 gap-3 sm:grid-cols-12'>
          <div className='space-y-1.5 sm:col-span-5'>
            <Label htmlFor={`${idPrefix}-amount`}>
              {t('Quota ({{currency}})', { currency: currencyLabel })}
            </Label>
            <Input
              id={`${idPrefix}-amount`}
              name='amount'
              type='number'
              step={quotaStep}
              min={0}
              inputMode='decimal'
              value={amountInput}
              onChange={(e) => setAmountInput(e.target.value)}
              placeholder={
                tokensOnly
                  ? t('Enter quota in tokens')
                  : t('Enter quota in {{currency}}', {
                      currency: currencyLabel,
                    })
              }
              required
            />
          </div>

          <div className='space-y-1.5 sm:col-span-7'>
            <Label htmlFor={`${idPrefix}-count`}>{t('Restock Count')}</Label>
            <div className='flex items-center gap-1.5'>
              <Input
                id={`${idPrefix}-count`}
                name='count'
                type='number'
                min={1}
                max={100}
                step={1}
                inputMode='numeric'
                value={countInput}
                onChange={(e) => setCountInput(e.target.value)}
                required
                className='w-20 tabular-nums'
              />
              <div className='flex flex-wrap gap-1'>
                {COUNT_PRESETS.map((preset) => (
                  <Button
                    key={preset}
                    type='button'
                    size='sm'
                    variant={parsedCount === preset ? 'secondary' : 'outline'}
                    className='h-8 px-2 text-xs tabular-nums'
                    onClick={() => setCountInput(String(preset))}
                  >
                    {preset}
                  </Button>
                ))}
              </div>
            </div>
          </div>
        </div>

        {/* Auto-generated Redemption Preview */}
        {selectedShop && selectedProduct && (
          <div className='bg-muted/40 flex flex-wrap items-center justify-between gap-2 rounded-lg border px-3.5 py-2.5 text-xs'>
            <div className='flex flex-wrap items-center gap-x-4 gap-y-1'>
              <span>
                <span className='text-muted-foreground'>
                  {t('Redemption Name:')}{' '}
                </span>
                <strong className='text-foreground'>{previewName}</strong>
              </span>
              <span className='tabular-nums'>
                <span className='text-muted-foreground'>{t('Each:')} </span>
                <strong>
                  {computedQuota > 0
                    ? formatQuotaWithCurrency(computedQuota)
                    : '-'}
                </strong>
              </span>
              <span>
                <span className='text-muted-foreground'>{t('Validity:')} </span>
                <strong>{t('Never expires')}</strong>
              </span>
            </div>
          </div>
        )}

        {/* Result Feedback */}
        {lastResult && (
          <Alert
            variant={
              lastResult.kind === 'ambiguous' ? 'destructive' : 'default'
            }
          >
            {lastResult.kind === 'success' ? (
              <CheckCircle2 className='text-success h-4 w-4' />
            ) : (
              <AlertTriangle className='h-4 w-4' />
            )}
            <AlertTitle>
              {lastResult.kind === 'success'
                ? t('Restock Succeeded')
                : t('Push Status Unknown — Codes Preserved')}
            </AlertTitle>
            <AlertDescription className='mt-1 space-y-2'>
              <div className='flex flex-wrap items-center justify-between gap-2'>
                <span>{lastResult.message}</span>
                <CopyButton
                  value={lastResult.codes.join('\n')}
                  variant='outline'
                  size='sm'
                  tooltip={t('Copy generated codes')}
                >
                  <span className='text-xs'>
                    {t('Copy {{count}} codes', {
                      count: lastResult.codes.length,
                    })}
                  </span>
                </CopyButton>
              </div>
            </AlertDescription>
          </Alert>
        )}

        <Button
          type='submit'
          className='w-full'
          disabled={isRestocking || !selectedProduct || isLoadingProducts}
        >
          {isRestocking ? (
            <Loader2 className='mr-2 h-4 w-4 animate-spin' />
          ) : (
            <PackagePlus className='mr-2 h-4 w-4' />
          )}
          {isRestocking
            ? t('Generating & Restocking...')
            : t('Generate & Restock to Card Shop')}
        </Button>
      </form>
    )
  }

  return (
    <Dialog
      open={props.open}
      onOpenChange={props.onOpenChange}
      title={t('Card Shop Restock')}
      description={t(
        'Generate infinite-validity redemption codes and push them directly to your card shop inventory.'
      )}
      maxWidth='xl'
      contentHeight='auto'
      bodyClassName='space-y-4'
      footer={
        <Button
          type='button'
          variant='outline'
          onClick={() => props.onOpenChange(false)}
          disabled={isRestocking}
        >
          {t('Close')}
        </Button>
      }
    >
      <Tabs
        value={activeTab}
        onValueChange={(value) => setActiveTab(value as 'restock' | 'setup')}
        className='w-full'
      >
        <TabsList className='w-full sm:w-fit'>
          <TabsTrigger value='restock'>
            <PackagePlus className='h-4 w-4' />
            {t('Quick Restock')}
          </TabsTrigger>
          <TabsTrigger value='setup'>
            <Settings2 className='h-4 w-4' />
            {t('Shop Setup')}
          </TabsTrigger>
        </TabsList>

        <TabsContent value='restock' className='mt-3 space-y-4'>
          {renderRestockTabContent()}
        </TabsContent>

        <TabsContent value='setup' className='mt-3'>
          <CardShopSetupPanel
            shops={shops}
            selectedShopId={selectedShopId}
            bridgeStatus={bridgeStatus}
            onRecheckBridge={async () => {
              const fresh = await pingCardShopBridge()
              setBridgeStatus(fresh)
              return fresh
            }}
            onSelectShop={setSelectedShopId}
            onShopsChanged={loadShops}
            onConnectionVerified={(shopId) => {
              setSelectedShopId(shopId)
              setActiveTab('restock')
            }}
          />
        </TabsContent>
      </Tabs>
    </Dialog>
  )
}
