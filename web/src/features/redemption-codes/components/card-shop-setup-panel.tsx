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
  Plus,
  RefreshCw,
  Trash2,
} from 'lucide-react'
import { type FormEvent, useEffect, useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { ConfirmDialog } from '@/components/confirm-dialog'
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
import { handleServerError } from '@/lib/handle-server-error'

import {
  createCardShop,
  deleteCardShop,
  listCardShopProducts,
  updateCardShop,
} from '../api'
import {
  bridgeListCardShopProducts,
  type CardShopBridgeStatus,
  isHostSupportedByBridge,
} from '../lib'
import type { CardShopType, CardShopView } from '../types'

const CARD_SHOP_PLATFORM_DEFAULTS: Record<
  CardShopType,
  { defaultName: string; defaultUrl: string }
> = {
  yunmao: {
    defaultName: '云猫卡网',
    defaultUrl: 'https://catfk.com',
  },
  liandong: {
    defaultName: '链动卡网',
    defaultUrl: 'https://wzyp.cn',
  },
}

function normalizeShopType(raw: string | undefined): CardShopType {
  return raw === 'liandong' ? 'liandong' : 'yunmao'
}

type CardShopSetupPanelProps = {
  shops: CardShopView[]
  selectedShopId: number | null
  bridgeStatus?: CardShopBridgeStatus
  onRecheckBridge?: () => Promise<CardShopBridgeStatus>
  onSelectShop: (shopId: number | null) => void
  onShopsChanged: (nextSelectedId?: number | null) => Promise<void>
  onConnectionVerified?: (shopId: number) => void
}

export function CardShopSetupPanel(props: CardShopSetupPanelProps) {
  const { t } = useTranslation()
  const idPrefix = useId()
  const [isCreatingNew, setIsCreatingNew] = useState(props.shops.length === 0)
  const [shopType, setShopType] = useState<CardShopType>('yunmao')
  const [name, setName] = useState(
    CARD_SHOP_PLATFORM_DEFAULTS.yunmao.defaultName
  )
  const [baseUrl, setBaseUrl] = useState(
    CARD_SHOP_PLATFORM_DEFAULTS.yunmao.defaultUrl
  )
  const [isSaving, setIsSaving] = useState(false)
  const [isTesting, setIsTesting] = useState(false)
  const [isRechecking, setIsRechecking] = useState(false)
  const [isDeleting, setIsDeleting] = useState(false)
  const [deleteConfirmOpen, setDeleteConfirmOpen] = useState(false)

  const selectedShop = isCreatingNew
    ? null
    : (props.shops.find((s) => s.id === props.selectedShopId) ??
      props.shops[0] ??
      null)

  useEffect(() => {
    if (props.shops.length === 0) {
      setIsCreatingNew(true)
    }
  }, [props.shops.length])

  useEffect(() => {
    if (isCreatingNew || !selectedShop) {
      const defaults = CARD_SHOP_PLATFORM_DEFAULTS.yunmao
      setShopType('yunmao')
      setName(defaults.defaultName)
      setBaseUrl(defaults.defaultUrl)
      return
    }
    setShopType(normalizeShopType(selectedShop.type))
    setName(selectedShop.name)
    setBaseUrl(selectedShop.base_url)
  }, [isCreatingNew, selectedShop])

  const isExtensionReadyForUrl = Boolean(
    props.bridgeStatus?.available &&
    isHostSupportedByBridge(baseUrl, props.bridgeStatus.supportedHosts)
  )

  const handleRecheck = async () => {
    if (!props.onRecheckBridge) return
    setIsRechecking(true)
    try {
      const status = await props.onRecheckBridge()
      if (status.available) {
        toast.success(t('Local browser extension connected'))
      } else {
        toast.warning(t('Local browser extension not detected'))
      }
    } finally {
      setIsRechecking(false)
    }
  }

  const handleSaveAndTest = async (e: FormEvent) => {
    e.preventDefault()
    const trimmedName = name.trim()
    if (!trimmedName) {
      toast.error(t('Please enter a card shop name'))
      return
    }

    setIsSaving(true)
    try {
      let savedShopId: number | null = null
      const defaults = CARD_SHOP_PLATFORM_DEFAULTS[shopType]
      const payload = {
        name: trimmedName,
        type: shopType,
        base_url: baseUrl.trim() || defaults.defaultUrl,
      }

      if (isCreatingNew || !selectedShop) {
        const res = await createCardShop(payload)
        if (!res.success || !res.data?.shop) {
          handleServerError(res, t('Failed to save card shop'))
          return
        }
        savedShopId = res.data.shop.id
        setIsCreatingNew(false)
        toast.success(t('Card shop created'))
      } else {
        const res = await updateCardShop(selectedShop.id, payload)
        if (!res.success || !res.data) {
          handleServerError(res, t('Failed to save card shop'))
          return
        }
        savedShopId = res.data.id
        toast.success(t('Card shop saved'))
      }

      await props.onShopsChanged(savedShopId)

      const canVerifyViaBridge = Boolean(
        props.bridgeStatus?.available &&
        isHostSupportedByBridge(
          payload.base_url,
          props.bridgeStatus.supportedHosts
        )
      )
      if (savedShopId && canVerifyViaBridge) {
        setIsTesting(true)
        try {
          const check = await bridgeListCardShopProducts(payload.base_url)
          if (check.ok && Array.isArray(check.products)) {
            toast.success(
              t('Connected! Found {{count}} product(s)', {
                count: check.products.length,
              })
            )
            props.onConnectionVerified?.(savedShopId)
          } else {
            toast.info(
              check.message ||
                t(
                  'Saved. Log in to the card shop in this browser to load stock via the local extension.'
                )
            )
          }
        } finally {
          setIsTesting(false)
        }
      } else if (savedShopId && selectedShop?.has_token) {
        setIsTesting(true)
        try {
          const check = await listCardShopProducts(savedShopId)
          if (check.success && check.data) {
            toast.success(
              t('Connected! Found {{count}} product(s)', {
                count: check.data.products.length,
              })
            )
            props.onConnectionVerified?.(savedShopId)
          }
        } finally {
          setIsTesting(false)
        }
      }
    } catch (error: unknown) {
      handleServerError(error, t('Failed to save card shop'))
    } finally {
      setIsSaving(false)
    }
  }

  const handleDeleteShop = async () => {
    if (!selectedShop) return
    setIsDeleting(true)
    try {
      const res = await deleteCardShop(selectedShop.id)
      if (!res.success) {
        handleServerError(res, t('Failed to delete card shop'))
        return
      }
      toast.success(t('Card shop deleted'))
      setDeleteConfirmOpen(false)
      await props.onShopsChanged(null)
    } catch (error: unknown) {
      handleServerError(error, t('Failed to delete card shop'))
    } finally {
      setIsDeleting(false)
    }
  }

  const merchantLoginUrl = `${(baseUrl.trim() || CARD_SHOP_PLATFORM_DEFAULTS[shopType].defaultUrl).replace(/\/+$/, '')}/merchant`

  return (
    <div className='space-y-4'>
      {/* Shop selector bar */}
      <div className='flex flex-wrap items-center justify-between gap-2'>
        <div className='flex flex-wrap items-center gap-1.5'>
          {props.shops.map((shop) => {
            const active = !isCreatingNew && selectedShop?.id === shop.id
            return (
              <Button
                key={shop.id}
                type='button'
                size='sm'
                variant={active ? 'default' : 'outline'}
                onClick={() => {
                  setIsCreatingNew(false)
                  props.onSelectShop(shop.id)
                }}
              >
                {shop.name}
              </Button>
            )
          })}
          <Button
            type='button'
            size='sm'
            variant={isCreatingNew ? 'default' : 'outline'}
            onClick={() => setIsCreatingNew(true)}
          >
            <Plus className='h-3.5 w-3.5' />
            {t('Add Card Shop')}
          </Button>
        </div>

        {selectedShop && !isCreatingNew && (
          <Button
            type='button'
            size='sm'
            variant='ghost'
            className='text-destructive hover:text-destructive'
            onClick={() => setDeleteConfirmOpen(true)}
          >
            <Trash2 className='h-3.5 w-3.5' />
            {t('Delete')}
          </Button>
        )}
      </div>

      {/* Local Browser Extension Status */}
      {isExtensionReadyForUrl ? (
        <div className='border-success/40 bg-success/10 flex flex-wrap items-center justify-between gap-3 rounded-lg border p-3 text-xs'>
          <div className='flex items-start gap-2.5'>
            <CheckCircle2
              className='text-success mt-0.5 h-4 w-4 shrink-0'
              aria-hidden='true'
            />
            <div className='space-y-0.5'>
              <p className='text-foreground font-semibold'>
                {t('Local browser extension connected')}
              </p>
              <p className='text-muted-foreground leading-relaxed'>
                {t(
                  'This shop uses your local browser network and logged-in session directly. No bookmarklet sync or cURL paste is required.'
                )}
              </p>
            </div>
          </div>
          <Button
            type='button'
            size='sm'
            variant='outline'
            onClick={() =>
              window.open(merchantLoginUrl, '_blank', 'noopener,noreferrer')
            }
          >
            <ExternalLink className='h-3.5 w-3.5' />
            {t('Open Card Shop Login')}
          </Button>
        </div>
      ) : (
        <div className='bg-muted/40 flex flex-wrap items-center justify-between gap-3 rounded-lg border p-3 text-xs'>
          <div className='flex items-start gap-2.5'>
            <AlertTriangle
              className='text-warning mt-0.5 h-4 w-4 shrink-0'
              aria-hidden='true'
            />
            <div className='space-y-0.5'>
              <p className='text-foreground font-semibold'>
                {t('Local browser extension not detected')}
              </p>
              <p className='text-muted-foreground leading-relaxed'>
                {t(
                  'Load the extensions/card-shop-bridge folder in Edge/Chrome, log in to your card shop merchant panel, then click Recheck.'
                )}
              </p>
            </div>
          </div>
          {props.onRecheckBridge && (
            <Button
              type='button'
              size='sm'
              variant='outline'
              disabled={isRechecking}
              onClick={() => void handleRecheck()}
            >
              <RefreshCw
                className={
                  isRechecking ? 'h-3.5 w-3.5 animate-spin' : 'h-3.5 w-3.5'
                }
              />
              {t('Recheck Extension')}
            </Button>
          )}
        </div>
      )}

      {/* Basic Shop Info Form */}
      <form onSubmit={handleSaveAndTest} className='space-y-3.5'>
        <div className='grid grid-cols-1 gap-3 sm:grid-cols-3'>
          <div className='space-y-1.5'>
            <Label htmlFor={`${idPrefix}-shop-type`}>{t('Platform')}</Label>
            <Select
              value={shopType}
              onValueChange={(val) => {
                if (!val) return
                const nextType = normalizeShopType(val)
                const prevDefaults = CARD_SHOP_PLATFORM_DEFAULTS[shopType]
                const nextDefaults = CARD_SHOP_PLATFORM_DEFAULTS[nextType]
                setShopType(nextType)
                if (isCreatingNew) {
                  if (!name.trim() || name === prevDefaults.defaultName) {
                    setName(nextDefaults.defaultName)
                  }
                  if (!baseUrl.trim() || baseUrl === prevDefaults.defaultUrl) {
                    setBaseUrl(nextDefaults.defaultUrl)
                  }
                }
              }}
            >
              <SelectTrigger id={`${idPrefix}-shop-type`}>
                <SelectValue>
                  {shopType === 'liandong'
                    ? t('Liandong (wzyp.cn)')
                    : t('Yunmao (catfk.com)')}
                </SelectValue>
              </SelectTrigger>
              <SelectContent>
                <SelectItem value='yunmao'>
                  {t('Yunmao (catfk.com)')}
                </SelectItem>
                <SelectItem value='liandong'>
                  {t('Liandong (wzyp.cn)')}
                </SelectItem>
              </SelectContent>
            </Select>
          </div>

          <div className='space-y-1.5'>
            <Label htmlFor={`${idPrefix}-shop-name`}>{t('Shop Name')}</Label>
            <Input
              id={`${idPrefix}-shop-name`}
              name='shop_name'
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder={CARD_SHOP_PLATFORM_DEFAULTS[shopType].defaultName}
              required
              maxLength={32}
            />
          </div>

          <div className='space-y-1.5'>
            <Label htmlFor={`${idPrefix}-base-url`}>{t('Card Shop URL')}</Label>
            <Input
              id={`${idPrefix}-base-url`}
              name='base_url'
              type='url'
              value={baseUrl}
              onChange={(e) => setBaseUrl(e.target.value)}
              placeholder={CARD_SHOP_PLATFORM_DEFAULTS[shopType].defaultUrl}
              autoCorrect='off'
              autoCapitalize='none'
              spellCheck={false}
              required
            />
          </div>
        </div>
        <p className='text-muted-foreground -mt-1.5 text-[11px]'>
          {t(
            'Used as the prefix for generated redemption code names (e.g. 云猫卡网10元)'
          )}
        </p>

        <div className='flex justify-end gap-2 pt-1'>
          <Button type='submit' disabled={isSaving || isTesting}>
            {(isSaving || isTesting) && (
              <Loader2 className='mr-2 h-4 w-4 animate-spin' />
            )}
            {!isSaving && !isTesting && <RefreshCw className='mr-2 h-4 w-4' />}
            {isCreatingNew
              ? t('Create Card Shop')
              : t('Save & Test Connection')}
          </Button>
        </div>
      </form>

      <ConfirmDialog
        destructive
        open={deleteConfirmOpen}
        onOpenChange={setDeleteConfirmOpen}
        handleConfirm={handleDeleteShop}
        isLoading={isDeleting}
        title={t('Delete Card Shop?')}
        desc={t(
          'Delete "{{name}}"? Existing redemption codes will not be affected.',
          { name: selectedShop?.name || '' }
        )}
        confirmText={t('Delete')}
      />
    </div>
  )
}
