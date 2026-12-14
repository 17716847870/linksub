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
  Box,
  Code2,
  Download,
  FileCode2,
  Loader2,
  Sparkles,
} from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { CopyButton } from '@/components/copy-button'
import { Dialog } from '@/components/dialog'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Label } from '@/components/ui/label'
import { Switch } from '@/components/ui/switch'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'

import type { Character } from './character'
import {
  buildHtmlDocument,
  buildReactComponentCode,
  downloadCharacterModelFiles,
  exportStandaloneHtmlFile,
  getCharacterExportMeta,
  getEstimatedStandaloneMb,
  triggerDownload,
  type ExportBackground,
  type ExportScope,
} from './character-export'

interface CharacterExportDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  character: Character
}

export default function CharacterExportDialog(
  props: CharacterExportDialogProps
) {
  const { t } = useTranslation()
  const [scope, setScope] = useState<ExportScope>('single')
  const [transparentBg, setTransparentBg] = useState(false)
  const [activeTab, setActiveTab] = useState<'standalone' | 'html' | 'react'>(
    'standalone'
  )
  const [isExportingHtml, setIsExportingHtml] = useState(false)
  const [isDownloadingModels, setIsDownloadingModels] = useState(false)
  const [progress, setProgress] = useState<{
    completed: number
    total: number
  } | null>(null)
  const abortRef = useRef<AbortController | null>(null)

  const currentMeta = getCharacterExportMeta(props.character)
  const background: ExportBackground = transparentBg ? 'transparent' : 'dark'
  const estimatedMb = getEstimatedStandaloneMb(scope, props.character)

  useEffect(() => {
    if (!props.open) {
      abortRef.current?.abort()
      abortRef.current = null
      setIsExportingHtml(false)
      setIsDownloadingModels(false)
      setProgress(null)
    }
  }, [props.open])

  const htmlSnippet = useMemo(
    () =>
      buildHtmlDocument({
        scope,
        character: props.character,
        background,
      }),
    [scope, props.character, background]
  )

  const reactSnippet = useMemo(
    () =>
      buildReactComponentCode({
        scope,
        character: props.character,
      }),
    [scope, props.character]
  )

  const handleDownloadStandalone = async () => {
    const controller = new AbortController()
    abortRef.current = controller
    setIsExportingHtml(true)
    setProgress(null)
    try {
      const result = await exportStandaloneHtmlFile({
        scope,
        character: props.character,
        background,
        signal: controller.signal,
        onProgress: (completed, total) => setProgress({ completed, total }),
      })
      toast.success(
        t('Exported {{fileName}} — open it directly in any browser.', {
          fileName: result.fileName,
        })
      )
    } catch (error) {
      if (error instanceof DOMException && error.name === 'AbortError') {
        return
      }
      toast.error(
        error instanceof Error
          ? error.message
          : t('Failed to export 3D character code')
      )
    } finally {
      setIsExportingHtml(false)
      setProgress(null)
      abortRef.current = null
    }
  }

  const handleDownloadModels = async () => {
    const controller = new AbortController()
    abortRef.current = controller
    setIsDownloadingModels(true)
    try {
      const count = await downloadCharacterModelFiles({
        scope,
        character: props.character,
        signal: controller.signal,
      })
      toast.success(
        t('Downloaded {{count}} 3D model file(s) (.glb).', { count })
      )
    } catch (error) {
      if (error instanceof DOMException && error.name === 'AbortError') {
        return
      }
      toast.error(
        error instanceof Error
          ? error.message
          : t('Failed to download 3D model file')
      )
    } finally {
      setIsDownloadingModels(false)
      abortRef.current = null
    }
  }

  const handleDownloadCodeSnippet = (kind: 'html' | 'react') => {
    if (kind === 'html') {
      const fileName =
        scope === 'all'
          ? 'ai-3d-characters.html'
          : `${props.character}-3d-character.html`
      triggerDownload(
        new Blob([htmlSnippet], { type: 'text/html;charset=utf-8' }),
        fileName
      )
      toast.success(t('Downloaded {{fileName}}', { fileName }))
      return
    }
    const fileName = 'Character3DShowcase.tsx'
    triggerDownload(
      new Blob([reactSnippet], { type: 'text/plain;charset=utf-8' }),
      fileName
    )
    toast.success(t('Downloaded {{fileName}}', { fileName }))
  }

  const isBusy = isExportingHtml || isDownloadingModels
  let standaloneActionText = t('Download Ready-to-Run HTML (~{{mb}} MB)', {
    mb: estimatedMb,
  })
  if (isExportingHtml && progress) {
    standaloneActionText = t('Packing 3D model ({{done}}/{{total}})...', {
      done: progress.completed,
      total: progress.total,
    })
  } else if (isExportingHtml) {
    standaloneActionText = t('Packing 3D model...')
  }

  return (
    <Dialog
      open={props.open}
      onOpenChange={props.onOpenChange}
      title={t('Export 3D Character Code')}
      description={t(
        'Export standalone HTML with embedded 3D models or copy ready-to-use code for your own website.'
      )}
      contentClassName='sm:max-w-2xl'
      footer={
        <Button
          type='button'
          variant='outline'
          onClick={() => props.onOpenChange(false)}
        >
          {t('Close')}
        </Button>
      }
    >
      <div className='space-y-4'>
        {/* Export scope & background options */}
        <div className='bg-muted/30 flex flex-wrap items-center justify-between gap-3 rounded-lg border px-3.5 py-2.5'>
          <div className='flex flex-wrap items-center gap-2'>
            <span className='text-muted-foreground text-xs font-medium'>
              {t('Export Scope')}:
            </span>
            <div className='inline-flex items-center gap-1.5'>
              <Button
                type='button'
                size='sm'
                variant={scope === 'single' ? 'default' : 'outline'}
                disabled={isBusy}
                onClick={() => setScope('single')}
              >
                {t('Current ({{name}})', { name: currentMeta.label })}
              </Button>
              <Button
                type='button'
                size='sm'
                variant={scope === 'all' ? 'default' : 'outline'}
                disabled={isBusy}
                onClick={() => setScope('all')}
              >
                {t('All 4 Characters')}
              </Button>
            </div>
          </div>

          <div className='flex items-center gap-2'>
            <Label
              htmlFor='character-export-transparent'
              className='text-xs font-normal'
            >
              {t('Transparent background')}
            </Label>
            <Switch
              id='character-export-transparent'
              checked={transparentBg}
              disabled={isBusy}
              onCheckedChange={setTransparentBg}
            />
          </div>
        </div>

        <Tabs
          value={activeTab}
          onValueChange={(value) => {
            if (
              value === 'standalone' ||
              value === 'html' ||
              value === 'react'
            ) {
              setActiveTab(value)
            }
          }}
        >
          <TabsList className='w-full'>
            <TabsTrigger value='standalone'>
              <Sparkles className='size-3.5' aria-hidden='true' />
              {t('Standalone HTML (Ready to Run)')}
            </TabsTrigger>
            <TabsTrigger value='html'>
              <FileCode2 className='size-3.5' aria-hidden='true' />
              {t('HTML Code')}
            </TabsTrigger>
            <TabsTrigger value='react'>
              <Code2 className='size-3.5' aria-hidden='true' />
              {t('React Component')}
            </TabsTrigger>
          </TabsList>

          <TabsContent value='standalone' className='mt-3 space-y-3'>
            <Alert>
              <Sparkles className='size-4' />
              <AlertDescription>
                {t(
                  'Embeds the 3D .glb model(s), cel-outline shader, animations, eye blinking, head tracking, and 360° drag controls into a single HTML file. Double-click to open in any browser or embed via iframe with zero setup.'
                )}
              </AlertDescription>
            </Alert>

            <div className='flex flex-wrap items-center gap-2.5'>
              <Button
                type='button'
                disabled={isBusy}
                onClick={() => {
                  void handleDownloadStandalone()
                }}
              >
                {isExportingHtml ? (
                  <Loader2 className='size-4 animate-spin' />
                ) : (
                  <Download className='size-4' />
                )}
                {standaloneActionText}
              </Button>
              <Button
                type='button'
                variant='outline'
                disabled={isBusy}
                onClick={() => {
                  void handleDownloadModels()
                }}
              >
                {isDownloadingModels ? (
                  <Loader2 className='size-4 animate-spin' />
                ) : (
                  <Box className='size-4' />
                )}
                {scope === 'all'
                  ? t('Download All 4 .glb Models')
                  : t('Download {{fileName}}', {
                      fileName: currentMeta.fileName,
                    })}
              </Button>
            </div>
          </TabsContent>

          <TabsContent value='html' className='mt-3 space-y-3'>
            <div className='flex flex-wrap items-center justify-between gap-2'>
              <p className='text-muted-foreground text-xs'>
                {t(
                  'Place the downloaded .glb file(s) in the same directory as this HTML file.'
                )}
              </p>
              <div className='flex items-center gap-1.5'>
                <CopyButton
                  value={htmlSnippet}
                  variant='outline'
                  size='sm'
                  aria-label={t('Copy HTML code')}
                >
                  {t('Copy Code')}
                </CopyButton>
                <Button
                  type='button'
                  variant='outline'
                  size='sm'
                  onClick={() => handleDownloadCodeSnippet('html')}
                >
                  <Download className='size-3.5' />
                  {t('Download .html')}
                </Button>
                <Button
                  type='button'
                  variant='outline'
                  size='sm'
                  disabled={isBusy}
                  onClick={() => {
                    void handleDownloadModels()
                  }}
                >
                  <Box className='size-3.5' />
                  {t('Download .glb')}
                </Button>
              </div>
            </div>
            <pre className='bg-muted/50 max-h-72 overflow-auto rounded-lg border p-3 font-mono text-xs leading-relaxed'>
              <code>{htmlSnippet}</code>
            </pre>
          </TabsContent>

          <TabsContent value='react' className='mt-3 space-y-3'>
            <div className='flex flex-wrap items-center justify-between gap-2'>
              <p className='text-muted-foreground text-xs'>
                {t(
                  'Install three (@types/three) and put the .glb model(s) in your public/ directory.'
                )}
              </p>
              <div className='flex items-center gap-1.5'>
                <CopyButton
                  value={reactSnippet}
                  variant='outline'
                  size='sm'
                  aria-label={t('Copy React component code')}
                >
                  {t('Copy Code')}
                </CopyButton>
                <Button
                  type='button'
                  variant='outline'
                  size='sm'
                  onClick={() => handleDownloadCodeSnippet('react')}
                >
                  <Download className='size-3.5' />
                  {t('Download .tsx')}
                </Button>
                <Button
                  type='button'
                  variant='outline'
                  size='sm'
                  disabled={isBusy}
                  onClick={() => {
                    void handleDownloadModels()
                  }}
                >
                  <Box className='size-3.5' />
                  {t('Download .glb')}
                </Button>
              </div>
            </div>
            <pre className='bg-muted/50 max-h-72 overflow-auto rounded-lg border p-3 font-mono text-xs leading-relaxed'>
              <code>{reactSnippet}</code>
            </pre>
          </TabsContent>
        </Tabs>
      </div>
    </Dialog>
  )
}
