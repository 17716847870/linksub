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
  Bookmark,
  Eye,
  EyeOff,
  KeyRound,
  Loader2,
  Plus,
  RefreshCw,
  Terminal,
  Trash2,
} from 'lucide-react'
import { type FormEvent, useCallback, useEffect, useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { ConfirmDialog } from '@/components/confirm-dialog'
import { CopyButton } from '@/components/copy-button'
import { StatusBadge } from '@/components/status-badge'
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
import { Separator } from '@/components/ui/separator'
import { Textarea } from '@/components/ui/textarea'
import { formatTimestampToDate } from '@/lib/format'
import { handleServerError } from '@/lib/handle-server-error'
import { cn } from '@/lib/utils'

import {
  createCardShop,
  deleteCardShop,
  getCardShopSyncConfig,
  listCardShopProducts,
  rotateCardShopSyncSecret,
  updateCardShop,
} from '../api'
import { buildCardShopBookmarklet, parseCurlInput } from '../lib'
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
  const [merchantToken, setMerchantToken] = useState('')
  const [cookie, setCookie] = useState('')
  const [curlInput, setCurlInput] = useState('')
  const [showToken, setShowToken] = useState(false)
  const [isSaving, setIsSaving] = useState(false)
  const [isTesting, setIsTesting] = useState(false)
  const [isRotating, setIsRotating] = useState(false)
  const [isDeleting, setIsDeleting] = useState(false)
  const [deleteConfirmOpen, setDeleteConfirmOpen] = useState(false)
  const [rotateConfirmOpen, setRotateConfirmOpen] = useState(false)
  const [syncSecret, setSyncSecret] = useState('')
  const [isLoadingSecret, setIsLoadingSecret] = useState(false)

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
      setMerchantToken('')
      setCookie('')
      setCurlInput('')
      setSyncSecret('')
      return
    }
    setShopType(normalizeShopType(selectedShop.type))
    setName(selectedShop.name)
    setBaseUrl(selectedShop.base_url)
    setMerchantToken('')
    setCookie('')
    setCurlInput('')

    let cancelled = false
    setIsLoadingSecret(true)
    void getCardShopSyncConfig(selectedShop.id)
      .then((res) => {
        if (cancelled) return
        if (res.success && res.data?.sync_secret) {
          setSyncSecret(res.data.sync_secret)
        }
      })
      .catch(() => {
        /* handled quietly; user can retry */
      })
      .finally(() => {
        if (!cancelled) setIsLoadingSecret(false)
      })

    return () => {
      cancelled = true
    }
  }, [isCreatingNew, selectedShop])

  const bookmarkletHref =
    selectedShop && syncSecret
      ? buildCardShopBookmarklet(
          window.location.origin,
          selectedShop.id,
          syncSecret
        )
      : ''

  const bindBookmarkletRef = useCallback(
    (el: HTMLAnchorElement | null) => {
      if (!el) return
      if (bookmarkletHref) {
        el.setAttribute('href', bookmarkletHref)
      } else {
        el.removeAttribute('href')
      }
    },
    [bookmarkletHref]
  )

  const handleParseCurl = () => {
    if (!curlInput.trim()) {
      toast.error(t('Please paste a cURL command first'))
      return
    }
    const parsed = parseCurlInput(curlInput)
    if (!parsed.merchantToken && !parsed.cookie) {
      toast.error(t('Could not detect Merchant-Token or Cookie from this cURL'))
      return
    }
    if (parsed.baseUrl) {
      setBaseUrl(parsed.baseUrl)
      if (
        parsed.baseUrl.includes('wzyp.cn') ||
        parsed.baseUrl.includes('ldxp.cn')
      ) {
        setShopType('liandong')
        if (
          isCreatingNew &&
          name === CARD_SHOP_PLATFORM_DEFAULTS.yunmao.defaultName
        ) {
          setName(CARD_SHOP_PLATFORM_DEFAULTS.liandong.defaultName)
        }
      }
    }
    if (parsed.merchantToken) setMerchantToken(parsed.merchantToken)
    if (parsed.cookie) setCookie(parsed.cookie)
    toast.success(t('Credentials extracted from cURL'))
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
        merchant_token: merchantToken.trim() || undefined,
        cookie: cookie.trim() || undefined,
        curl_command:
          !merchantToken.trim() && !cookie.trim() && curlInput.trim()
            ? curlInput.trim()
            : undefined,
      }

      if (isCreatingNew || !selectedShop) {
        const res = await createCardShop(payload)
        if (!res.success || !res.data?.shop) {
          handleServerError(res, t('Failed to save card shop'))
          return
        }
        savedShopId = res.data.shop.id
        setSyncSecret(res.data.sync_secret || '')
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

      setMerchantToken('')
      setCookie('')
      setCurlInput('')
      await props.onShopsChanged(savedShopId)

      const hasNewCreds = Boolean(
        payload.merchant_token || payload.cookie || payload.curl_command
      )
      if (savedShopId && (hasNewCreds || selectedShop?.has_token)) {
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
          } else {
            toast.warning(
              check.message ||
                t('Saved, but live connection check failed. Sync login first.')
            )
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

  const handleRotateSecret = async () => {
    if (!selectedShop) return
    setIsRotating(true)
    try {
      const res = await rotateCardShopSyncSecret(selectedShop.id)
      if (!res.success || !res.data?.sync_secret) {
        handleServerError(res, t('Failed to rotate sync secret'))
        return
      }
      setSyncSecret(res.data.sync_secret)
      toast.success(
        t('Sync secret rotated. Please update your browser bookmarklet.')
      )
      setRotateConfirmOpen(false)
    } catch (error: unknown) {
      handleServerError(error, t('Failed to rotate sync secret'))
    } finally {
      setIsRotating(false)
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

      {/* Method B: Browser Bookmarklet Sync (Primary) */}
      {selectedShop && !isCreatingNew && (
        <div className='bg-muted/40 space-y-3 rounded-lg border p-3.5'>
          <div className='flex flex-wrap items-center justify-between gap-2'>
            <div className='flex items-center gap-2'>
              <Bookmark className='text-primary h-4 w-4' aria-hidden='true' />
              <span className='text-sm font-semibold'>
                {t('One-Click Browser Bookmarklet Sync (Recommended)')}
              </span>
            </div>
            <StatusBadge
              label={
                selectedShop.has_token
                  ? t('Session synced')
                  : t('Not synced yet')
              }
              variant={selectedShop.has_token ? 'success' : 'warning'}
              size='sm'
              copyable={false}
            />
          </div>

          <p className='text-muted-foreground text-xs leading-relaxed'>
            {t(
              '1. Drag the button below to your browser bookmarks bar (or copy the bookmarklet code). 2. Log in to the card shop merchant panel (finish CAPTCHA), then click that bookmark to sync your session automatically.'
            )}
          </p>

          <div className='flex flex-wrap items-center gap-2'>
            <a
              ref={bindBookmarkletRef}
              draggable={Boolean(bookmarkletHref)}
              onClick={(e) => {
                e.preventDefault()
                toast.info(
                  t(
                    'Drag this button to your bookmarks bar, or use the Copy button on the right'
                  )
                )
              }}
              className={cn(
                'bg-primary text-primary-foreground inline-flex h-8 cursor-grab items-center gap-1.5 rounded-md px-3 text-xs font-medium shadow-xs select-none active:cursor-grabbing',
                !bookmarkletHref && 'pointer-events-none opacity-50'
              )}
            >
              <Bookmark className='h-3.5 w-3.5' aria-hidden='true' />
              {isLoadingSecret
                ? t('Loading...')
                : t('Sync {{name}} Login', { name: selectedShop.name })}
            </a>

            {bookmarkletHref && (
              <CopyButton
                value={bookmarkletHref}
                variant='outline'
                size='sm'
                tooltip={t('Copy bookmarklet code')}
              >
                <span className='text-xs'>{t('Copy Bookmarklet')}</span>
              </CopyButton>
            )}

            <Button
              type='button'
              size='sm'
              variant='ghost'
              onClick={() => setRotateConfirmOpen(true)}
              disabled={isRotating}
            >
              <KeyRound className='h-3.5 w-3.5' />
              {t('Reset Sync Secret')}
            </Button>
          </div>

          {selectedShop.session_updated_time > 0 && (
            <div className='text-muted-foreground text-[11px]'>
              {t('Last synced:')}{' '}
              {formatTimestampToDate(selectedShop.session_updated_time)}
              {selectedShop.token_preview
                ? ` · Token: ${selectedShop.token_preview}`
                : ''}
            </div>
          )}
        </div>
      )}

      {/* Basic Info + Method A Fallback Form */}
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

        <Separator />

        <div className='space-y-3'>
          <div className='flex items-center gap-2'>
            <Terminal
              className='text-muted-foreground h-4 w-4'
              aria-hidden='true'
            />
            <span className='text-sm font-semibold'>
              {t('Fallback: Paste cURL or Token Manually')}
            </span>
          </div>

          <div className='space-y-1.5'>
            <div className='flex items-center justify-between gap-2'>
              <Label htmlFor={`${idPrefix}-curl`}>
                {t('Paste cURL (Optional)')}
              </Label>
              <Button
                type='button'
                size='sm'
                variant='outline'
                onClick={handleParseCurl}
              >
                {t('Extract Credentials')}
              </Button>
            </div>
            <Textarea
              id={`${idPrefix}-curl`}
              name='curl_command'
              value={curlInput}
              onChange={(e) => setCurlInput(e.target.value)}
              rows={3}
              spellCheck={false}
              placeholder={t(
                'Paste any authenticated merchantApi cURL from browser DevTools (Network -> Copy as cURL)'
              )}
              className='font-mono text-xs'
            />
          </div>

          <div className='space-y-1.5'>
            <Label htmlFor={`${idPrefix}-token`}>Merchant-Token</Label>
            <div className='flex items-center gap-1.5'>
              <Input
                id={`${idPrefix}-token`}
                name='merchant_token'
                type={showToken ? 'text' : 'password'}
                value={merchantToken}
                onChange={(e) => setMerchantToken(e.target.value)}
                autoComplete='off'
                spellCheck={false}
                placeholder={
                  selectedShop?.has_token
                    ? t('Leave blank to keep existing token ({{preview}})', {
                        preview: selectedShop.token_preview,
                      })
                    : t('Enter Merchant-Token or extract from cURL')
                }
                className='font-mono text-xs'
              />
              <Button
                type='button'
                variant='outline'
                size='icon'
                aria-pressed={showToken}
                aria-label={showToken ? t('Hide token') : t('Show token')}
                onClick={() => setShowToken((prev) => !prev)}
              >
                {showToken ? (
                  <EyeOff className='h-4 w-4' />
                ) : (
                  <Eye className='h-4 w-4' />
                )}
              </Button>
            </div>
          </div>

          <div className='space-y-1.5'>
            <Label htmlFor={`${idPrefix}-cookie`}>
              {t('Cookie (Optional, for WAF)')}
            </Label>
            <Textarea
              id={`${idPrefix}-cookie`}
              name='cookie'
              value={cookie}
              onChange={(e) => setCookie(e.target.value)}
              rows={2}
              spellCheck={false}
              placeholder={
                selectedShop?.has_cookie
                  ? t('Leave blank to keep existing Cookie')
                  : t('Optional full Cookie string if WAF requires it')
              }
              className='font-mono text-xs'
            />
          </div>
        </div>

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

      <ConfirmDialog
        open={rotateConfirmOpen}
        onOpenChange={setRotateConfirmOpen}
        handleConfirm={handleRotateSecret}
        isLoading={isRotating}
        title={t('Reset Sync Secret?')}
        desc={t(
          'Existing browser bookmarklets for this card shop will stop working immediately. You will need to drag or copy the new bookmarklet.'
        )}
        confirmText={t('Reset')}
      />
    </div>
  )
}
