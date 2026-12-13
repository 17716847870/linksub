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
import { useQuery } from '@tanstack/react-query'
import {
  AlertTriangle,
  Bot,
  Brain,
  ChevronDown,
  ChevronRight,
  Download,
  Terminal,
  Trash2,
  User as UserIcon,
} from 'lucide-react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'

import { CopyButton } from '@/components/copy-button'
import {
  SideDrawerSection,
  sideDrawerContentClassName,
  sideDrawerFooterClassName,
  sideDrawerFormClassName,
  sideDrawerHeaderClassName,
} from '@/components/drawer-layout'
import { StatusBadge } from '@/components/status-badge'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import {
  Sheet,
  SheetClose,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet'
import { Skeleton } from '@/components/ui/skeleton'
import { toIntlLocale } from '@/i18n/languages'
import { formatNumber, formatTimestampToDate } from '@/lib/format'
import { requireServerSuccess } from '@/lib/server-error-message'

import { chatRecordsQueryKeys, getChatRecordDetail } from '../api'
import {
  decryptChatRecordWireItem,
  type LoadedLocalVaultKey,
} from '../lib/vault-crypto'

interface ChatRecordDetailDrawerProps {
  recordId: number | null
  vaultKey: LoadedLocalVaultKey | null
  open: boolean
  onOpenChange: (open: boolean) => void
  onRequestExport: (id: number) => void
  onRequestDelete: (id: number) => void
}

function getRoleMeta(role: string): {
  labelKey: string
  variant: 'neutral' | 'blue' | 'success' | 'warning'
  isUser: boolean
  isSystem: boolean
} {
  if (role === 'system' || role === 'developer') {
    return {
      labelKey: 'System',
      variant: 'neutral',
      isUser: false,
      isSystem: true,
    }
  }
  if (role === 'assistant') {
    return {
      labelKey: 'Assistant',
      variant: 'success',
      isUser: false,
      isSystem: false,
    }
  }
  if (role === 'tool') {
    return {
      labelKey: 'Tool',
      variant: 'warning',
      isUser: false,
      isSystem: false,
    }
  }
  return {
    labelKey: 'User',
    variant: 'blue',
    isUser: true,
    isSystem: false,
  }
}

export function ChatRecordDetailDrawer(props: ChatRecordDetailDrawerProps) {
  const { t, i18n } = useTranslation()
  const locale = toIntlLocale(i18n.resolvedLanguage || i18n.language)
  const [reasoningExpanded, setReasoningExpanded] = useState(false)

  const detailQuery = useQuery({
    queryKey: [
      ...chatRecordsQueryKeys.detail(props.recordId ?? 0),
      props.vaultKey?.fingerprint ?? '',
    ],
    queryFn: async () => {
      const res = requireServerSuccess(
        await getChatRecordDetail(props.recordId ?? 0)
      )
      if (!props.vaultKey) {
        throw new Error('Vault key not loaded')
      }
      return decryptChatRecordWireItem(
        props.vaultKey.encryptPrivateKey,
        res.data
      )
    },
    enabled: props.open && Boolean(props.recordId) && Boolean(props.vaultKey),
  })

  const record = detailQuery.data

  return (
    <Sheet open={props.open} onOpenChange={props.onOpenChange}>
      <SheetContent
        side='right'
        className={sideDrawerContentClassName('sm:max-w-3xl')}
      >
        <SheetHeader className={sideDrawerHeaderClassName()}>
          <SheetTitle>
            {record
              ? `${t('Conversation Detail')} #${record.id}`
              : t('Conversation Detail')}
          </SheetTitle>
          <SheetDescription>
            {record
              ? `${record.username} · ${record.model_name} · ${formatTimestampToDate(record.created_at)}`
              : t(
                  'Inspect the full archived request messages and AI response.'
                )}
          </SheetDescription>
        </SheetHeader>

        <div className={sideDrawerFormClassName()}>
          {detailQuery.isLoading && (
            <div className='space-y-3'>
              <Skeleton className='h-16 w-full' />
              <Skeleton className='h-28 w-full' />
              <Skeleton className='h-36 w-full' />
            </div>
          )}

          {!detailQuery.isLoading && record && (
            <div className='space-y-4'>
              {record.decryption_error && (
                <Alert variant='destructive'>
                  <AlertTriangle className='size-4' />
                  <AlertDescription>
                    {t(
                      'Failed to decrypt this chat record locally with the current private key.'
                    )}
                  </AlertDescription>
                </Alert>
              )}

              {record.truncated && (
                <Alert>
                  <AlertTriangle className='size-4' />
                  <AlertDescription>
                    {t(
                      'Part of this conversation exceeded the per-record storage limit and was safely truncated.'
                    )}
                  </AlertDescription>
                </Alert>
              )}

              <SideDrawerSection>
                <div className='grid grid-cols-2 gap-3 text-xs sm:grid-cols-4'>
                  <div>
                    <div className='text-muted-foreground'>{t('User')}</div>
                    <div className='mt-0.5 font-medium'>
                      {record.username} (#{record.user_id})
                    </div>
                  </div>
                  <div>
                    <div className='text-muted-foreground'>{t('Model')}</div>
                    <div className='mt-0.5 font-mono font-medium break-all'>
                      {record.model_name || '-'}
                    </div>
                  </div>
                  <div>
                    <div className='text-muted-foreground'>
                      {t('Source / Format')}
                    </div>
                    <div className='mt-0.5 flex flex-wrap items-center gap-1'>
                      <StatusBadge
                        label={
                          record.source === 'playground'
                            ? t('Playground')
                            : t('API')
                        }
                        variant={
                          record.source === 'playground' ? 'warning' : 'blue'
                        }
                        size='sm'
                        copyable={false}
                      />
                      <StatusBadge
                        label={record.format || '-'}
                        variant='neutral'
                        size='sm'
                        copyable={false}
                      />
                    </div>
                  </div>
                  <div>
                    <div className='text-muted-foreground'>{t('Tokens')}</div>
                    <div className='mt-0.5 font-mono tabular-nums'>
                      {formatNumber(record.prompt_tokens, locale)} /{' '}
                      {formatNumber(record.completion_tokens, locale)}
                    </div>
                  </div>
                  {record.token_name && (
                    <div className='col-span-2'>
                      <div className='text-muted-foreground'>{t('Token')}</div>
                      <div className='mt-0.5 font-medium'>
                        {record.token_name}
                      </div>
                    </div>
                  )}
                  {record.request_id && (
                    <div className='col-span-2'>
                      <div className='text-muted-foreground'>
                        {t('Request ID')}
                      </div>
                      <div className='mt-0.5 flex items-center gap-1 font-mono break-all'>
                        <span>{record.request_id}</span>
                        <CopyButton
                          value={record.request_id}
                          size='icon'
                          className='size-6'
                          iconClassName='size-3'
                        />
                      </div>
                    </div>
                  )}
                </div>
              </SideDrawerSection>

              <div className='space-y-3'>
                <h3 className='text-sm font-semibold'>
                  {t('Request Messages')} ({record.messages.length})
                </h3>
                {record.messages.length === 0 ? (
                  <p className='text-muted-foreground text-xs'>
                    {t('No request messages captured.')}
                  </p>
                ) : (
                  <div className='space-y-2.5'>
                    {record.messages
                      .map((msg, position) => ({
                        entryKey: `${record.id}-${msg.role}-${position}-${msg.content.slice(0, 24)}`,
                        msg,
                      }))
                      .map(({ entryKey, msg }) => {
                        const meta = getRoleMeta(msg.role)
                        return (
                          <div
                            key={entryKey}
                            className='bg-card rounded-lg border p-3'
                          >
                            <div className='mb-1.5 flex items-center justify-between gap-2'>
                              <div className='flex items-center gap-1.5'>
                                {meta.isSystem && (
                                  <Terminal
                                    className='text-muted-foreground size-3.5'
                                    aria-hidden='true'
                                  />
                                )}
                                {meta.isUser && (
                                  <UserIcon
                                    className='text-primary size-3.5'
                                    aria-hidden='true'
                                  />
                                )}
                                {!meta.isSystem && !meta.isUser && (
                                  <Bot
                                    className='text-muted-foreground size-3.5'
                                    aria-hidden='true'
                                  />
                                )}
                                <StatusBadge
                                  label={t(meta.labelKey)}
                                  variant={meta.variant}
                                  size='sm'
                                  copyable={false}
                                />
                              </div>
                              <CopyButton
                                value={msg.content}
                                size='icon'
                                className='size-7'
                                iconClassName='size-3.5'
                              />
                            </div>
                            <pre className='font-sans text-sm leading-relaxed break-words whitespace-pre-wrap'>
                              {msg.content}
                            </pre>
                          </div>
                        )
                      })}
                  </div>
                )}
              </div>

              {record.reasoning_content.trim() !== '' && (
                <div className='bg-muted/30 rounded-lg border p-3'>
                  <div className='flex items-center justify-between gap-2'>
                    <button
                      type='button'
                      onClick={() => setReasoningExpanded((v) => !v)}
                      aria-expanded={reasoningExpanded}
                      className='flex items-center gap-1.5 text-xs font-semibold'
                    >
                      {reasoningExpanded ? (
                        <ChevronDown className='size-3.5' aria-hidden='true' />
                      ) : (
                        <ChevronRight className='size-3.5' aria-hidden='true' />
                      )}
                      <Brain
                        className='text-muted-foreground size-3.5'
                        aria-hidden='true'
                      />
                      <span>{t('Reasoning Content')}</span>
                    </button>
                    <CopyButton
                      value={record.reasoning_content}
                      size='icon'
                      className='size-7'
                      iconClassName='size-3.5'
                    />
                  </div>
                  {reasoningExpanded && (
                    <pre className='text-muted-foreground mt-2 font-sans text-xs leading-relaxed break-words whitespace-pre-wrap'>
                      {record.reasoning_content}
                    </pre>
                  )}
                </div>
              )}

              <div className='space-y-2'>
                <div className='flex items-center justify-between gap-2'>
                  <h3 className='text-sm font-semibold'>{t('AI Response')}</h3>
                  {record.response_content && (
                    <CopyButton
                      value={record.response_content}
                      size='icon'
                      className='size-7'
                      iconClassName='size-3.5'
                    />
                  )}
                </div>
                <div className='bg-primary/[0.04] border-primary/20 rounded-lg border p-3.5'>
                  {record.response_content ? (
                    <pre className='font-sans text-sm leading-relaxed break-words whitespace-pre-wrap'>
                      {record.response_content}
                    </pre>
                  ) : (
                    <span className='text-muted-foreground text-xs'>
                      {t('Empty response content')}
                    </span>
                  )}
                </div>
              </div>
            </div>
          )}
        </div>

        <SheetFooter className={sideDrawerFooterClassName()}>
          {record && (
            <div className='flex flex-wrap items-center gap-2'>
              <Button
                type='button'
                variant='outline'
                size='sm'
                onClick={() => props.onRequestExport(record.id)}
              >
                <Download className='size-3.5' />
                {t('Export & Delete')}
              </Button>
              <Button
                type='button'
                variant='destructive'
                size='sm'
                onClick={() => props.onRequestDelete(record.id)}
              >
                <Trash2 className='size-3.5' />
                {t('Delete')}
              </Button>
            </div>
          )}
          <SheetClose render={<Button variant='outline' size='sm' />}>
            {t('Close')}
          </SheetClose>
        </SheetFooter>
      </SheetContent>
    </Sheet>
  )
}
