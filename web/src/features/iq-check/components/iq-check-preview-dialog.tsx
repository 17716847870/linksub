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
import { Code2, Eye, RotateCw, Trash2 } from 'lucide-react'
import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { CopyButton } from '@/components/copy-button'
import { Dialog } from '@/components/dialog'
import { GroupBadge } from '@/components/group-badge'
import { Button } from '@/components/ui/button'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { toIntlLocale } from '@/i18n/languages'

import { buildSandboxedHtmlDoc, formatDurationMs } from '../lib/sandbox'
import type { IQCheckResultItem } from '../types'

interface IQCheckPreviewDialogProps {
  item: IQCheckResultItem | null
  isAdmin: boolean
  onOpenChange: (open: boolean) => void
  onDelete?: (item: IQCheckResultItem) => void
}

export function IQCheckPreviewDialog(props: IQCheckPreviewDialogProps) {
  const { t, i18n } = useTranslation()
  const locale = toIntlLocale(i18n.resolvedLanguage || i18n.language)
  const [activeTab, setActiveTab] = useState<'preview' | 'source'>('preview')
  const [reloadCounter, setReloadCounter] = useState(0)

  const item = props.item

  const sandboxedDoc = useMemo(() => {
    if (!item?.html_content) {
      return ''
    }
    return buildSandboxedHtmlDoc(item.html_content)
  }, [item?.html_content])

  let modelSummary = ''
  if (item) {
    modelSummary = item.reasoning_effort
      ? `${item.model} (${item.reasoning_effort})`
      : item.model
  }

  const description = item
    ? `${modelSummary} · ${formatDurationMs(item.duration_ms, locale)} · ${new Date(item.created_at * 1000).toLocaleString(locale)} · ${t('Auto-deletes on')} ${new Date(item.expires_at * 1000).toLocaleString(locale)}`
    : ''

  const groupDescription = item?.group_description
    ? t(item.group_description)
    : ''

  return (
    <Dialog
      open={item !== null}
      onOpenChange={(open) => {
        if (!open) {
          setActiveTab('preview')
          setReloadCounter(0)
        }
        props.onOpenChange(open)
      }}
      title={
        item ? (
          <span className='inline-flex flex-wrap items-center gap-2'>
            <GroupBadge group={item.group_name} />
            {groupDescription ? (
              <span className='text-muted-foreground text-sm font-normal'>
                {groupDescription}
              </span>
            ) : null}
          </span>
        ) : (
          ''
        )
      }
      description={description}
      contentClassName='sm:max-w-5xl max-h-[92vh]'
      footer={
        item ? (
          <div className='flex w-full flex-wrap items-center justify-between gap-2'>
            <div className='flex items-center gap-2'>
              {props.isAdmin && props.onDelete ? (
                <Button
                  type='button'
                  variant='destructive'
                  size='sm'
                  onClick={() => props.onDelete?.(item)}
                >
                  <Trash2 className='size-3.5' aria-hidden='true' />
                  <span>{t('Delete')}</span>
                </Button>
              ) : null}
            </div>

            <div className='flex items-center gap-2'>
              <CopyButton
                value={item.html_content}
                variant='outline'
                size='sm'
                tooltip={t('Copy HTML')}
              >
                <span>{t('Copy HTML')}</span>
              </CopyButton>
              <Button
                type='button'
                variant='outline'
                size='sm'
                onClick={() => props.onOpenChange(false)}
              >
                {t('Close')}
              </Button>
            </div>
          </div>
        ) : null
      }
    >
      {item ? (
        <div className='flex flex-col gap-3'>
          {item.prompt ? (
            <div className='bg-muted/40 flex items-start justify-between gap-2 rounded-lg border px-3 py-2 text-xs'>
              <div className='min-w-0 flex-1'>
                <span className='text-muted-foreground mr-1.5 font-medium'>
                  {t('Prompt')}:
                </span>
                <span className='text-foreground break-words whitespace-pre-wrap'>
                  {item.prompt}
                </span>
              </div>
              <CopyButton
                value={item.prompt}
                size='icon'
                className='size-7'
                tooltip={t('Copy prompt')}
              />
            </div>
          ) : null}

          <Tabs
            value={activeTab}
            onValueChange={(value) => {
              if (value === 'preview' || value === 'source') {
                setActiveTab(value)
              }
            }}
          >
            <div className='flex flex-wrap items-center justify-between gap-2'>
              <TabsList>
                <TabsTrigger value='preview'>
                  <Eye className='size-3.5' aria-hidden='true' />
                  <span>{t('Live preview')}</span>
                </TabsTrigger>
                <TabsTrigger value='source'>
                  <Code2 className='size-3.5' aria-hidden='true' />
                  <span>{t('HTML source')}</span>
                </TabsTrigger>
              </TabsList>

              {activeTab === 'preview' ? (
                <Button
                  type='button'
                  size='xs'
                  variant='outline'
                  onClick={() => setReloadCounter((prev) => prev + 1)}
                >
                  <RotateCw className='size-3.5' aria-hidden='true' />
                  <span>{t('Reload preview')}</span>
                </Button>
              ) : null}
            </div>

            <TabsContent value='preview' className='mt-2'>
              <div className='overflow-hidden rounded-lg border bg-white'>
                <iframe
                  key={`${item.id}-${reloadCounter}`}
                  sandbox='allow-scripts'
                  referrerPolicy='no-referrer'
                  srcDoc={sandboxedDoc}
                  title={t('HTML preview for {{group}}', {
                    group: item.group_name,
                  })}
                  className='h-[60vh] min-h-[360px] w-full border-0 bg-white'
                />
              </div>
            </TabsContent>

            <TabsContent value='source' className='mt-2'>
              <pre className='bg-muted/50 max-h-[60vh] overflow-auto rounded-lg border p-3 font-mono text-xs leading-relaxed break-all whitespace-pre-wrap'>
                <code>{item.html_content}</code>
              </pre>
            </TabsContent>
          </Tabs>
        </div>
      ) : null}
    </Dialog>
  )
}
