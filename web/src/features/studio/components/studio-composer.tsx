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
  AtSign,
  Film,
  Globe,
  Image as ImageIcon,
  ImagePlus,
  Images,
  Info,
  Loader2,
  Music,
  PenLine,
  RotateCcw,
  Sparkles,
  Upload,
  Video,
  X,
  Zap,
} from 'lucide-react'
import { type DragEvent, type RefObject, useId, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
  Popover,
  PopoverContent,
  PopoverDescription,
  PopoverHeader,
  PopoverTitle,
  PopoverTrigger,
} from '@/components/ui/popover'
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { Textarea } from '@/components/ui/textarea'
import { cn } from '@/lib/utils'

import {
  DEFAULT_IMAGE_COUNTS,
  DEFAULT_IMAGE_QUALITIES,
  DEFAULT_IMAGE_SIZES,
  DEFAULT_VIDEO_DURATIONS,
  DEFAULT_VIDEO_RATIOS,
  DEFAULT_VIDEO_RESOLUTIONS,
  STUDIO_GALLERY_IMAGE_DND_MIME,
  STUDIO_MAX_PROMPT_LENGTH,
  STUDIO_MAX_REFERENCE_IMAGES,
  STUDIO_MAX_UPLOAD_MB,
} from '../constants'
import type {
  StudioCatalogModel,
  StudioComposerState,
  StudioImageMode,
  StudioKind,
  StudioReferenceAsset,
  StudioReferenceSlot,
  StudioVideoMode,
} from '../types'

type StudioComposerProps = {
  state: StudioComposerState
  models: StudioCatalogModel[]
  seriesList: string[]
  selectedModel: StudioCatalogModel | null
  isCatalogLoading: boolean
  isSubmitting: boolean
  hasApiKey: boolean
  promptInputRef: RefObject<HTMLTextAreaElement | null>
  onKindChange: (kind: StudioKind) => void
  onVideoModeChange: (mode: StudioVideoMode) => void
  onImageModeChange: (mode: StudioImageMode) => void
  onSeriesChange: (series: string) => void
  onModelChange: (model: string) => void
  onPromptChange: (prompt: string) => void
  onDurationChange: (duration: number) => void
  onAspectRatioChange: (ratio: string) => void
  onResolutionChange: (resolution: string) => void
  onImageSizeChange: (size: string) => void
  onImageQualityChange: (quality: string) => void
  onImageCountChange: (count: number) => void
  onShareToPlazaChange: (share: boolean) => void
  onAddReferences: (assets: StudioReferenceAsset[]) => void
  onDropGalleryImage?: (itemId: number, slot: StudioReferenceSlot) => void
  onRemoveReference: (id: string) => void
  onRandomInspiration: () => void
  onReset: () => void
  onSubmit: () => void
}

const ACCEPTED_SLOT_MIME_TYPES: Record<
  StudioReferenceSlot,
  ReadonlySet<string>
> = {
  image: new Set([
    'image/png',
    'image/jpeg',
    'image/jpg',
    'image/webp',
    'image/gif',
  ]),
  first_frame: new Set(['image/png', 'image/jpeg', 'image/jpg', 'image/webp']),
  last_frame: new Set(['image/png', 'image/jpeg', 'image/jpg', 'image/webp']),
  video: new Set(['video/mp4', 'video/webm', 'video/quicktime']),
  audio: new Set([
    'audio/mpeg',
    'audio/mp3',
    'audio/wav',
    'audio/x-wav',
    'audio/mp4',
    'audio/x-m4a',
    'audio/ogg',
  ]),
}

const ACCEPTED_SLOT_EXTENSIONS: Record<
  StudioReferenceSlot,
  ReadonlySet<string>
> = {
  image: new Set(['.png', '.jpg', '.jpeg', '.webp', '.gif']),
  first_frame: new Set(['.png', '.jpg', '.jpeg', '.webp']),
  last_frame: new Set(['.png', '.jpg', '.jpeg', '.webp']),
  video: new Set(['.mp4', '.webm', '.mov']),
  audio: new Set(['.mp3', '.wav', '.m4a', '.mp4', '.ogg']),
}

function isImageReferenceSlot(slot: StudioReferenceSlot): boolean {
  return slot === 'image' || slot === 'first_frame' || slot === 'last_frame'
}

function isAcceptedStudioFile(slot: StudioReferenceSlot, file: File): boolean {
  const mime = file.type.trim().toLowerCase()
  if (mime) {
    return ACCEPTED_SLOT_MIME_TYPES[slot].has(mime)
  }
  const lowerName = file.name.trim().toLowerCase()
  const dotIdx = lowerName.lastIndexOf('.')
  if (dotIdx < 0) return false
  return ACCEPTED_SLOT_EXTENSIONS[slot].has(lowerName.slice(dotIdx))
}

function hasDraggedFiles(dataTransfer: DataTransfer | null): boolean {
  if (!dataTransfer) return false
  if (dataTransfer.types && [...dataTransfer.types].includes('Files')) {
    return true
  }
  return (dataTransfer.files?.length ?? 0) > 0
}

function canSlotAcceptDrag(
  slot: StudioReferenceSlot,
  dataTransfer: DataTransfer | null
): boolean {
  if (!dataTransfer) return false
  if (hasDraggedFiles(dataTransfer)) return true
  if (
    isImageReferenceSlot(slot) &&
    dataTransfer.types &&
    [...dataTransfer.types].includes(STUDIO_GALLERY_IMAGE_DND_MIME)
  ) {
    return true
  }
  return false
}

function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.addEventListener('load', () => {
      if (typeof reader.result === 'string') {
        resolve(reader.result)
      } else {
        reject(new Error('Failed to read file'))
      }
    })
    reader.addEventListener('error', () =>
      reject(new Error('Failed to read file'))
    )
    reader.readAsDataURL(file)
  })
}

function resolveResolutionLabel(
  resolution: string,
  t: (key: string) => string
): string {
  const lower = resolution.toLowerCase()
  if (lower === '480p') return `480P ${t('Economy')}`
  if (lower === '720p') return `720P ${t('HD')}`
  if (lower === '1080p') return `1080P ${t('Full HD')}`
  return resolution.toUpperCase()
}

function resolveQualityLabel(
  quality: string,
  t: (key: string) => string
): string {
  const lower = quality.toLowerCase()
  if (lower === 'auto') return t('Auto')
  if (lower === 'standard') return t('Standard')
  if (lower === 'hd') return t('HD')
  if (lower === 'low') return t('Low')
  if (lower === 'medium') return t('Medium')
  if (lower === 'high') return t('High')
  return quality
}

export function StudioComposer(props: StudioComposerProps) {
  const { t } = useTranslation()
  const [mentionOpen, setMentionOpen] = useState(false)
  const [dragActiveSlot, setDragActiveSlot] =
    useState<StudioReferenceSlot | null>(null)
  const dragDepthRef = useRef<Partial<Record<StudioReferenceSlot, number>>>({})
  const formId = useId()
  const imageInputRef = useRef<HTMLInputElement | null>(null)
  const videoInputRef = useRef<HTMLInputElement | null>(null)
  const audioInputRef = useRef<HTMLInputElement | null>(null)
  const firstFrameInputRef = useRef<HTMLInputElement | null>(null)
  const lastFrameInputRef = useRef<HTMLInputElement | null>(null)

  const state = props.state
  const selectedModel = props.selectedModel

  const filteredModels = props.models.filter((item) => {
    if (!state.series) return true
    return item.series === state.series
  })

  const seriesItems = props.seriesList.map((series) => ({
    value: series,
    label: series,
  }))

  const modelItems = filteredModels.map((item) => ({
    value: item.model_name,
    label: item.model_name,
  }))

  const durations = selectedModel?.durations?.length
    ? selectedModel.durations
    : DEFAULT_VIDEO_DURATIONS
  const durationItems = durations.map((sec) => ({
    value: String(sec),
    label: `${sec}s`,
  }))

  const ratios = selectedModel?.aspect_ratios?.length
    ? selectedModel.aspect_ratios
    : DEFAULT_VIDEO_RATIOS
  const ratioItems = ratios.map((ratio) => ({
    value: ratio,
    label: ratio,
  }))

  const resolutions = selectedModel?.resolutions?.length
    ? selectedModel.resolutions
    : DEFAULT_VIDEO_RESOLUTIONS
  const resolutionItems = resolutions.map((res) => ({
    value: res,
    label: resolveResolutionLabel(res, t),
  }))

  const imageSizes = selectedModel?.sizes?.length
    ? selectedModel.sizes
    : DEFAULT_IMAGE_SIZES
  const imageSizeItems = imageSizes.map((size) => ({
    value: size,
    label: size,
  }))

  const maxCount = selectedModel?.max_count || 4
  const imageCounts = DEFAULT_IMAGE_COUNTS.filter((count) => count <= maxCount)
  if (imageCounts.length === 0) imageCounts.push(1)
  const imageCountItems = imageCounts.map((count) => ({
    value: String(count),
    label: `${count}`,
  }))

  const imageQualities = selectedModel?.qualities?.length
    ? selectedModel.qualities
    : DEFAULT_IMAGE_QUALITIES
  const imageQualityItems = imageQualities.map((quality) => ({
    value: quality,
    label: resolveQualityLabel(quality, t),
  }))

  const supportsRefImage = selectedModel?.supports_reference_image ?? true
  const supportsRefVideo = selectedModel?.supports_reference_video ?? false
  const supportsRefAudio = selectedModel?.supports_reference_audio ?? false
  const supportsOmniMedia = supportsRefVideo || supportsRefAudio
  const supportsFirstLastFrame = selectedModel
    ? selectedModel.modes.includes('first_last_frame')
    : false
  const maxRefImages =
    selectedModel?.max_reference_images ||
    (state.kind === 'image' ? STUDIO_MAX_REFERENCE_IMAGES : 1)

  const showOmniSlots =
    state.kind === 'video' &&
    state.videoMode === 'omni_reference' &&
    (supportsRefImage || supportsRefVideo || supportsRefAudio)
  const showFirstLastSlots =
    state.kind === 'video' &&
    state.videoMode === 'first_last_frame' &&
    supportsFirstLastFrame
  const showImageEditSlot =
    state.kind === 'image' && state.imageMode === 'image_to_image'
  const hasUploadPanel =
    showOmniSlots || showFirstLastSlots || showImageEditSlot

  const imageRefs = state.references.filter((ref) => ref.slot === 'image')
  const videoRef = state.references.find((ref) => ref.slot === 'video')
  const audioRef = state.references.find((ref) => ref.slot === 'audio')
  const firstFrameRef = state.references.find(
    (ref) => ref.slot === 'first_frame'
  )
  const lastFrameRef = state.references.find((ref) => ref.slot === 'last_frame')

  const handleFileSelection = async (
    slot: StudioReferenceSlot,
    files: FileList | File[] | null
  ) => {
    if (!files || files.length === 0) return

    const fileList = [...files]
    const validTypeFiles = fileList.filter((file) =>
      isAcceptedStudioFile(slot, file)
    )
    if (validTypeFiles.length < fileList.length) {
      toast.error(t('No files match the accepted types.'))
    }
    if (validTypeFiles.length === 0) return

    const maxBytes = STUDIO_MAX_UPLOAD_MB * 1024 * 1024
    const nextAssets: StudioReferenceAsset[] = []

    const existingImageCount = maxRefImages === 1 ? 0 : imageRefs.length
    const remainingImageSlots = Math.max(0, maxRefImages - existingImageCount)

    const selectedFiles =
      slot === 'image'
        ? validTypeFiles.slice(0, remainingImageSlots)
        : validTypeFiles.slice(0, 1)

    if (slot === 'image' && validTypeFiles.length > remainingImageSlots) {
      toast.warning(
        t('Up to {{count}} reference images are allowed.', {
          count: maxRefImages,
        })
      )
    }

    for (const file of selectedFiles) {
      if (file.size > maxBytes) {
        toast.error(
          t('File "{{name}}" exceeds the {{max}}MB size limit.', {
            name: file.name,
            max: STUDIO_MAX_UPLOAD_MB,
          })
        )
        continue
      }
      try {
        const dataUrl = await readFileAsDataUrl(file)
        const previewUrl =
          typeof URL.createObjectURL === 'function'
            ? URL.createObjectURL(file)
            : dataUrl
        nextAssets.push({
          id: `${slot}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
          slot,
          name: file.name,
          mimeType: file.type || 'application/octet-stream',
          previewUrl,
          dataUrl,
          file,
        })
      } catch {
        toast.error(t('Failed to read selected file.'))
      }
    }

    if (nextAssets.length > 0) {
      props.onAddReferences(nextAssets)
    }
  }

  const getSlotDragProps = (slot: StudioReferenceSlot) => ({
    'data-drag-active': dragActiveSlot === slot ? 'true' : undefined,
    onDragEnter: (event: DragEvent<HTMLButtonElement>) => {
      if (!canSlotAcceptDrag(slot, event.dataTransfer)) return
      event.preventDefault()
      event.stopPropagation()
      event.dataTransfer.dropEffect = 'copy'
      dragDepthRef.current[slot] = (dragDepthRef.current[slot] ?? 0) + 1
      setDragActiveSlot(slot)
    },
    onDragOver: (event: DragEvent<HTMLButtonElement>) => {
      if (!canSlotAcceptDrag(slot, event.dataTransfer)) return
      event.preventDefault()
      event.stopPropagation()
      event.dataTransfer.dropEffect = 'copy'
      if ((dragDepthRef.current[slot] ?? 0) === 0) {
        dragDepthRef.current[slot] = 1
      }
      if (dragActiveSlot !== slot) {
        setDragActiveSlot(slot)
      }
    },
    onDragLeave: () => {
      const nextDepth = Math.max(0, (dragDepthRef.current[slot] ?? 0) - 1)
      dragDepthRef.current[slot] = nextDepth
      if (nextDepth === 0) {
        setDragActiveSlot((prev) => (prev === slot ? null : prev))
      }
    },
    onDrop: (event: DragEvent<HTMLButtonElement>) => {
      if (!canSlotAcceptDrag(slot, event.dataTransfer)) return
      event.preventDefault()
      event.stopPropagation()
      dragDepthRef.current[slot] = 0
      setDragActiveSlot(null)
      if (event.dataTransfer.files && event.dataTransfer.files.length > 0) {
        void handleFileSelection(slot, event.dataTransfer.files)
        return
      }
      if (isImageReferenceSlot(slot) && props.onDropGalleryImage) {
        const rawId = event.dataTransfer.getData(STUDIO_GALLERY_IMAGE_DND_MIME)
        const itemId = Number.parseInt(rawId, 10)
        if (Number.isInteger(itemId) && itemId > 0) {
          props.onDropGalleryImage(itemId, slot)
        }
      }
    },
  })

  const slotClassName = (slot: StudioReferenceSlot, overflowHidden = false) =>
    cn(
      'focus-visible:ring-ring relative flex h-20 w-20 flex-col items-center justify-center gap-1 rounded-xl border border-dashed p-1.5 text-center transition-colors outline-none focus-visible:ring-2',
      overflowHidden && 'overflow-hidden',
      dragActiveSlot === slot
        ? 'border-primary bg-primary/10 ring-primary/20 ring-2 [&>*]:pointer-events-none'
        : 'border-border bg-muted/30 hover:bg-muted/60'
    )

  const renderImageSlotBody = (
    slot: StudioReferenceSlot,
    label: string,
    previewAsset?: StudioReferenceAsset
  ) => {
    if (dragActiveSlot === slot) {
      return (
        <>
          <Upload className='text-primary size-4' aria-hidden='true' />
          <span className='text-primary text-[11px] leading-tight font-medium'>
            {t('Drop to upload')}
          </span>
        </>
      )
    }
    if (previewAsset) {
      return (
        <img
          src={previewAsset.previewUrl}
          alt={previewAsset.name}
          className='absolute inset-0 size-full object-cover'
        />
      )
    }
    return (
      <>
        <ImagePlus
          className='text-muted-foreground size-4'
          aria-hidden='true'
        />
        <span className='text-muted-foreground text-[11px] leading-tight'>
          {label}
        </span>
      </>
    )
  }

  const insertMention = (assetName: string) => {
    const cleanName = assetName.replaceAll(/\s+/g, '_')
    const token = `@${cleanName} `
    const textarea = props.promptInputRef.current
    if (!textarea) {
      props.onPromptChange(
        `${state.prompt}${state.prompt ? ' ' : ''}${token}`.slice(
          0,
          STUDIO_MAX_PROMPT_LENGTH
        )
      )
      setMentionOpen(false)
      return
    }

    const start = textarea.selectionStart ?? state.prompt.length
    const end = textarea.selectionEnd ?? state.prompt.length
    const nextValue = (
      state.prompt.slice(0, start) +
      token +
      state.prompt.slice(end)
    ).slice(0, STUDIO_MAX_PROMPT_LENGTH)
    props.onPromptChange(nextValue)
    setMentionOpen(false)
    requestAnimationFrame(() => {
      textarea.focus()
      const cursor = Math.min(nextValue.length, start + token.length)
      textarea.setSelectionRange(cursor, cursor)
    })
  }

  const canSubmit =
    !props.isSubmitting &&
    props.hasApiKey &&
    Boolean(state.model) &&
    state.prompt.trim().length > 0

  let submitLabel =
    state.kind === 'video' ? t('Generate video') : t('Generate image')
  if (props.isSubmitting) {
    submitLabel = t('Generating...')
  }

  const engineBadgeText = state.series
    ? `${state.series} ${state.kind === 'video' ? t('Video') : t('Image')}`
    : ''

  return (
    <div
      data-slot='studio-composer'
      className='bg-background/95 supports-[backdrop-filter]:bg-background/85 border-t px-3 py-3 backdrop-blur sm:px-4'
    >
      <form
        id={formId}
        onSubmit={(event) => {
          event.preventDefault()
          if (canSubmit) props.onSubmit()
        }}
        className='mx-auto flex w-full max-w-4xl flex-col gap-2.5 sm:flex-row sm:items-stretch'
      >
        <div
          data-slot='studio-kind'
          role='group'
          aria-label={t('Creation type')}
          className='flex shrink-0 flex-row gap-1.5 sm:flex-col sm:justify-center'
        >
          <Button
            type='button'
            size='sm'
            variant={state.kind === 'video' ? 'default' : 'outline'}
            aria-pressed={state.kind === 'video'}
            className='flex-1 gap-1.5 sm:h-16 sm:w-12 sm:flex-none sm:flex-col sm:px-1.5'
            onClick={() => props.onKindChange('video')}
          >
            <Film className='size-4' aria-hidden='true' />
            <span className='text-xs'>{t('Video')}</span>
          </Button>
          <Button
            type='button'
            size='sm'
            variant={state.kind === 'image' ? 'default' : 'outline'}
            aria-pressed={state.kind === 'image'}
            className='flex-1 gap-1.5 sm:h-16 sm:w-12 sm:flex-none sm:flex-col sm:px-1.5'
            onClick={() => props.onKindChange('image')}
          >
            <ImageIcon className='size-4' aria-hidden='true' />
            <span className='text-xs'>{t('Image')}</span>
          </Button>
        </div>

        <div
          className='bg-card flex min-w-0 flex-1 flex-col gap-3 rounded-2xl border p-3 shadow-sm'
          onDragOver={(event) => {
            if (hasDraggedFiles(event.dataTransfer)) {
              event.preventDefault()
            }
          }}
          onDrop={(event) => {
            if (hasDraggedFiles(event.dataTransfer)) {
              event.preventDefault()
            }
          }}
        >
          <div className='flex flex-wrap items-center justify-between gap-2 border-b pb-2'>
            <div
              data-slot='studio-modes'
              className='flex flex-wrap items-center gap-1'
            >
              {state.kind === 'video' ? (
                <>
                  <Button
                    type='button'
                    size='xs'
                    variant={
                      state.videoMode === 'omni_reference'
                        ? 'secondary'
                        : 'ghost'
                    }
                    aria-pressed={state.videoMode === 'omni_reference'}
                    onClick={() => props.onVideoModeChange('omni_reference')}
                  >
                    <Sparkles className='size-3.5' aria-hidden='true' />
                    <span>
                      {supportsOmniMedia
                        ? t('Omni reference')
                        : t('Image to video')}
                    </span>
                  </Button>
                  {supportsFirstLastFrame && (
                    <Button
                      type='button'
                      size='xs'
                      variant={
                        state.videoMode === 'first_last_frame'
                          ? 'secondary'
                          : 'ghost'
                      }
                      aria-pressed={state.videoMode === 'first_last_frame'}
                      onClick={() =>
                        props.onVideoModeChange('first_last_frame')
                      }
                    >
                      <Images className='size-3.5' aria-hidden='true' />
                      <span>{t('First & last frame')}</span>
                    </Button>
                  )}
                  <Button
                    type='button'
                    size='xs'
                    variant={
                      state.videoMode === 'text_to_video'
                        ? 'secondary'
                        : 'ghost'
                    }
                    aria-pressed={state.videoMode === 'text_to_video'}
                    onClick={() => props.onVideoModeChange('text_to_video')}
                  >
                    <PenLine className='size-3.5' aria-hidden='true' />
                    <span>{t('Text to video')}</span>
                  </Button>
                </>
              ) : (
                <>
                  <Button
                    type='button'
                    size='xs'
                    variant={
                      state.imageMode === 'text_to_image'
                        ? 'secondary'
                        : 'ghost'
                    }
                    aria-pressed={state.imageMode === 'text_to_image'}
                    onClick={() => props.onImageModeChange('text_to_image')}
                  >
                    <PenLine className='size-3.5' aria-hidden='true' />
                    <span>{t('Text to image')}</span>
                  </Button>
                  <Button
                    type='button'
                    size='xs'
                    variant={
                      state.imageMode === 'image_to_image'
                        ? 'secondary'
                        : 'ghost'
                    }
                    aria-pressed={state.imageMode === 'image_to_image'}
                    onClick={() => props.onImageModeChange('image_to_image')}
                  >
                    <ImagePlus className='size-3.5' aria-hidden='true' />
                    <span>{t('Image to image')}</span>
                  </Button>
                </>
              )}
            </div>

            <Button
              type='button'
              size='xs'
              variant='ghost'
              onClick={props.onReset}
            >
              <RotateCcw className='size-3' aria-hidden='true' />
              <span>{t('Reset')}</span>
            </Button>
          </div>

          <div className='flex flex-col gap-3 md:flex-row md:items-start'>
            {hasUploadPanel && (
              <div className='flex shrink-0 flex-col gap-1.5'>
                <input
                  ref={imageInputRef}
                  type='file'
                  accept='image/png,image/jpeg,image/webp,image/gif'
                  multiple={maxRefImages > 1}
                  className='sr-only'
                  onChange={(event) => {
                    void handleFileSelection('image', event.target.files)
                    event.target.value = ''
                  }}
                />
                <input
                  ref={videoInputRef}
                  type='file'
                  accept='video/mp4,video/webm,video/quicktime'
                  className='sr-only'
                  onChange={(event) => {
                    void handleFileSelection('video', event.target.files)
                    event.target.value = ''
                  }}
                />
                <input
                  ref={audioInputRef}
                  type='file'
                  accept='audio/mpeg,audio/wav,audio/mp4,audio/ogg'
                  className='sr-only'
                  onChange={(event) => {
                    void handleFileSelection('audio', event.target.files)
                    event.target.value = ''
                  }}
                />
                <input
                  ref={firstFrameInputRef}
                  type='file'
                  accept='image/png,image/jpeg,image/webp'
                  className='sr-only'
                  onChange={(event) => {
                    void handleFileSelection('first_frame', event.target.files)
                    event.target.value = ''
                  }}
                />
                <input
                  ref={lastFrameInputRef}
                  type='file'
                  accept='image/png,image/jpeg,image/webp'
                  className='sr-only'
                  onChange={(event) => {
                    void handleFileSelection('last_frame', event.target.files)
                    event.target.value = ''
                  }}
                />

                <div className='flex flex-wrap items-center gap-2'>
                  {((showOmniSlots && supportsRefImage) ||
                    showImageEditSlot) && (
                    <button
                      type='button'
                      aria-label={t('Reference image')}
                      title={t('Click or drag image here')}
                      onClick={() => imageInputRef.current?.click()}
                      className={slotClassName('image', true)}
                      {...getSlotDragProps('image')}
                    >
                      {renderImageSlotBody(
                        'image',
                        t('Reference image'),
                        maxRefImages === 1 ? imageRefs[0] : undefined
                      )}
                      {imageRefs.length > 0 && dragActiveSlot !== 'image' && (
                        <Badge
                          variant='secondary'
                          className='absolute -top-1.5 -right-1.5 h-4 min-w-4 px-1 text-[10px] tabular-nums'
                        >
                          {imageRefs.length}
                        </Badge>
                      )}
                    </button>
                  )}

                  {showOmniSlots && supportsRefVideo && (
                    <button
                      type='button'
                      aria-label={t('Reference video')}
                      title={t('Click or drag file here')}
                      onClick={() => videoInputRef.current?.click()}
                      className={slotClassName('video')}
                      {...getSlotDragProps('video')}
                    >
                      {dragActiveSlot === 'video' ? (
                        <>
                          <Upload
                            className='text-primary size-4'
                            aria-hidden='true'
                          />
                          <span className='text-primary text-[11px] leading-tight font-medium'>
                            {t('Drop to upload')}
                          </span>
                        </>
                      ) : (
                        <>
                          <Video
                            className='text-muted-foreground size-4'
                            aria-hidden='true'
                          />
                          <span className='text-muted-foreground text-[11px] leading-tight'>
                            {t('Reference video')}
                          </span>
                        </>
                      )}
                      {videoRef && dragActiveSlot !== 'video' && (
                        <Badge
                          variant='secondary'
                          className='absolute -top-1.5 -right-1.5 h-4 min-w-4 px-1 text-[10px]'
                        >
                          1
                        </Badge>
                      )}
                    </button>
                  )}

                  {showOmniSlots && supportsRefAudio && (
                    <button
                      type='button'
                      aria-label={t('Reference audio')}
                      title={t('Click or drag file here')}
                      onClick={() => audioInputRef.current?.click()}
                      className={slotClassName('audio')}
                      {...getSlotDragProps('audio')}
                    >
                      {dragActiveSlot === 'audio' ? (
                        <>
                          <Upload
                            className='text-primary size-4'
                            aria-hidden='true'
                          />
                          <span className='text-primary text-[11px] leading-tight font-medium'>
                            {t('Drop to upload')}
                          </span>
                        </>
                      ) : (
                        <>
                          <Music
                            className='text-muted-foreground size-4'
                            aria-hidden='true'
                          />
                          <span className='text-muted-foreground text-[11px] leading-tight'>
                            {t('Reference audio')}
                          </span>
                        </>
                      )}
                      {audioRef && dragActiveSlot !== 'audio' && (
                        <Badge
                          variant='secondary'
                          className='absolute -top-1.5 -right-1.5 h-4 min-w-4 px-1 text-[10px]'
                        >
                          1
                        </Badge>
                      )}
                    </button>
                  )}

                  {showFirstLastSlots && (
                    <>
                      <button
                        type='button'
                        aria-label={t('First frame')}
                        title={t('Click or drag image here')}
                        onClick={() => firstFrameInputRef.current?.click()}
                        className={slotClassName('first_frame', true)}
                        {...getSlotDragProps('first_frame')}
                      >
                        {renderImageSlotBody(
                          'first_frame',
                          t('First frame'),
                          firstFrameRef
                        )}
                      </button>

                      <button
                        type='button'
                        aria-label={t('Last frame')}
                        title={t('Click or drag image here')}
                        onClick={() => lastFrameInputRef.current?.click()}
                        className={slotClassName('last_frame', true)}
                        {...getSlotDragProps('last_frame')}
                      >
                        {renderImageSlotBody(
                          'last_frame',
                          t('Last frame'),
                          lastFrameRef
                        )}
                      </button>
                    </>
                  )}
                </div>

                {showOmniSlots && (
                  <div className='flex justify-end'>
                    <Popover>
                      <PopoverTrigger
                        render={
                          <button
                            type='button'
                            className='text-muted-foreground hover:text-foreground inline-flex items-center gap-1 text-[11px] transition-colors'
                          />
                        }
                      >
                        <span>{t('Asset guidelines')}</span>
                        <Info className='size-3' aria-hidden='true' />
                      </PopoverTrigger>
                      <PopoverContent align='start' className='w-72'>
                        <PopoverHeader>
                          <PopoverTitle>{t('Asset guidelines')}</PopoverTitle>
                          <PopoverDescription>
                            {supportsOmniMedia
                              ? t(
                                  'Attach reference images (PNG, JPEG, WEBP, GIF, up to {{count}} files, {{max}}MB each) or optional video/audio references. Use @ to mention an asset in your prompt.',
                                  {
                                    count: maxRefImages,
                                    max: STUDIO_MAX_UPLOAD_MB,
                                  }
                                )
                              : t(
                                  'This model supports up to {{count}} reference image (PNG, JPEG, WEBP, GIF, max {{max}}MB). Video and audio references are not supported by this model.',
                                  {
                                    count: maxRefImages,
                                    max: STUDIO_MAX_UPLOAD_MB,
                                  }
                                )}
                          </PopoverDescription>
                        </PopoverHeader>
                      </PopoverContent>
                    </Popover>
                  </div>
                )}
              </div>
            )}

            <div className='flex min-w-0 flex-1 flex-col gap-2'>
              <Textarea
                ref={props.promptInputRef}
                value={state.prompt}
                onChange={(event) => props.onPromptChange(event.target.value)}
                onKeyDown={(event) => {
                  if (
                    (event.metaKey || event.ctrlKey) &&
                    event.key === 'Enter' &&
                    !event.nativeEvent.isComposing
                  ) {
                    event.preventDefault()
                    if (canSubmit) props.onSubmit()
                  }
                }}
                maxLength={STUDIO_MAX_PROMPT_LENGTH}
                rows={3}
                aria-label={t('Generation prompt')}
                placeholder={
                  state.kind === 'video'
                    ? t(
                        'Turn imagination into the next frame. Describe the scene or type @ to mention assets...'
                      )
                    : t(
                        'Describe the image you want to create, style, lighting, and composition...'
                      )
                }
                className='min-h-20 resize-none border-0 bg-transparent px-1 py-0.5 shadow-none focus-visible:ring-0'
              />

              {state.references.length > 0 && (
                <div className='flex flex-wrap gap-1.5'>
                  {state.references.map((asset) => (
                    <div
                      key={asset.id}
                      className='bg-muted/60 inline-flex max-w-44 items-center gap-1.5 rounded-md border px-1.5 py-0.5 text-xs'
                    >
                      {asset.slot === 'video' && (
                        <Video
                          className='text-muted-foreground size-3.5 shrink-0'
                          aria-hidden='true'
                        />
                      )}
                      {asset.slot === 'audio' && (
                        <Music
                          className='text-muted-foreground size-3.5 shrink-0'
                          aria-hidden='true'
                        />
                      )}
                      {asset.slot !== 'video' && asset.slot !== 'audio' && (
                        <img
                          src={asset.previewUrl}
                          alt={asset.name}
                          className='size-4 shrink-0 rounded-xs object-cover'
                        />
                      )}
                      <span className='truncate'>{asset.name}</span>
                      <button
                        type='button'
                        aria-label={`${t('Remove')} ${asset.name}`}
                        className='text-muted-foreground hover:text-foreground shrink-0'
                        onClick={() => props.onRemoveReference(asset.id)}
                      >
                        <X className='size-3' aria-hidden='true' />
                      </button>
                    </div>
                  ))}
                </div>
              )}

              <div className='text-muted-foreground flex flex-wrap items-center justify-between gap-2 text-xs'>
                <div className='flex flex-wrap items-center gap-2'>
                  <span className='hidden sm:inline'>Ctrl / ⌘ + Enter</span>
                  {state.kind === 'video' && (
                    <Button
                      type='button'
                      size='xs'
                      variant={state.shareToPlaza ? 'secondary' : 'ghost'}
                      aria-pressed={state.shareToPlaza}
                      onClick={() =>
                        props.onShareToPlazaChange(!state.shareToPlaza)
                      }
                    >
                      <Globe
                        className={cn(
                          'size-3',
                          state.shareToPlaza && 'text-primary'
                        )}
                        aria-hidden='true'
                      />
                      <span>{t('Share to Video Plaza')}</span>
                    </Button>
                  )}
                </div>
                <div className='ml-auto flex flex-wrap items-center gap-2'>
                  <Button
                    type='button'
                    size='xs'
                    variant='ghost'
                    onClick={props.onRandomInspiration}
                  >
                    <Sparkles className='size-3' aria-hidden='true' />
                    <span>{t('Random inspiration')}</span>
                  </Button>

                  <Popover open={mentionOpen} onOpenChange={setMentionOpen}>
                    <PopoverTrigger
                      render={
                        <Button type='button' size='xs' variant='ghost' />
                      }
                    >
                      <AtSign className='size-3' aria-hidden='true' />
                      <span>{t('Mention asset')}</span>
                    </PopoverTrigger>
                    <PopoverContent align='end' className='w-60 p-2'>
                      {state.references.length === 0 ? (
                        <p className='text-muted-foreground p-1.5 text-xs'>
                          {t(
                            'Upload a reference asset first to mention it in your prompt.'
                          )}
                        </p>
                      ) : (
                        <div className='space-y-1'>
                          {state.references.map((asset) => (
                            <button
                              key={asset.id}
                              type='button'
                              className='hover:bg-accent flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-xs'
                              onClick={() => insertMention(asset.name)}
                            >
                              <AtSign
                                className='text-muted-foreground size-3 shrink-0'
                                aria-hidden='true'
                              />
                              <span className='truncate'>{asset.name}</span>
                            </button>
                          ))}
                        </div>
                      )}
                    </PopoverContent>
                  </Popover>

                  <span className='tabular-nums'>
                    {state.prompt.length}/{STUDIO_MAX_PROMPT_LENGTH}
                  </span>
                </div>
              </div>
            </div>
          </div>

          <div className='flex flex-wrap items-center justify-between gap-2 border-t pt-2.5'>
            <div className='flex flex-wrap items-center gap-1.5'>
              <Select
                items={seriesItems}
                value={state.series}
                disabled={props.isCatalogLoading || seriesItems.length === 0}
                onValueChange={(value) => {
                  if (value) props.onSeriesChange(value)
                }}
              >
                <SelectTrigger
                  aria-label={t('Model series')}
                  size='sm'
                  className='max-w-44 min-w-28'
                >
                  <span className='text-muted-foreground text-xs'>
                    {t('Series')}
                  </span>
                  <SelectValue placeholder={t('None')} />
                </SelectTrigger>
                <SelectContent alignItemWithTrigger={false}>
                  <SelectGroup>
                    {seriesItems.map((item) => (
                      <SelectItem key={item.value} value={item.value}>
                        {item.label}
                      </SelectItem>
                    ))}
                  </SelectGroup>
                </SelectContent>
              </Select>

              <Select
                items={modelItems}
                value={state.model}
                disabled={props.isCatalogLoading || modelItems.length === 0}
                onValueChange={(value) => {
                  if (value) props.onModelChange(value)
                }}
              >
                <SelectTrigger
                  aria-label={t('Model')}
                  size='sm'
                  className='max-w-56 min-w-36'
                >
                  <span className='text-muted-foreground text-xs'>
                    {t('Model')}
                  </span>
                  <SelectValue
                    placeholder={
                      props.isCatalogLoading
                        ? t('Loading...')
                        : t('No available models')
                    }
                  />
                </SelectTrigger>
                <SelectContent alignItemWithTrigger={false}>
                  <SelectGroup>
                    {modelItems.map((item) => (
                      <SelectItem key={item.value} value={item.value}>
                        {item.label}
                      </SelectItem>
                    ))}
                  </SelectGroup>
                </SelectContent>
              </Select>

              {state.kind === 'video' ? (
                <>
                  <Select
                    items={durationItems}
                    value={String(state.duration)}
                    onValueChange={(value) => {
                      if (!value) return
                      const parsed = Number(value)
                      if (Number.isFinite(parsed) && parsed > 0) {
                        props.onDurationChange(parsed)
                      }
                    }}
                  >
                    <SelectTrigger aria-label={t('Video duration')} size='sm'>
                      <span className='text-muted-foreground text-xs'>
                        {t('Duration')}
                      </span>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent alignItemWithTrigger={false}>
                      <SelectGroup>
                        {durationItems.map((item) => (
                          <SelectItem key={item.value} value={item.value}>
                            {item.label}
                          </SelectItem>
                        ))}
                      </SelectGroup>
                    </SelectContent>
                  </Select>

                  <Select
                    items={ratioItems}
                    value={state.aspectRatio}
                    onValueChange={(value) => {
                      if (value) props.onAspectRatioChange(value)
                    }}
                  >
                    <SelectTrigger aria-label={t('Aspect ratio')} size='sm'>
                      <span className='text-muted-foreground text-xs'>
                        {t('Ratio')}
                      </span>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent alignItemWithTrigger={false}>
                      <SelectGroup>
                        {ratioItems.map((item) => (
                          <SelectItem key={item.value} value={item.value}>
                            {item.label}
                          </SelectItem>
                        ))}
                      </SelectGroup>
                    </SelectContent>
                  </Select>

                  <Select
                    items={resolutionItems}
                    value={state.resolution}
                    onValueChange={(value) => {
                      if (value) props.onResolutionChange(value)
                    }}
                  >
                    <SelectTrigger aria-label={t('Resolution')} size='sm'>
                      <span className='text-muted-foreground text-xs'>
                        {t('Resolution')}
                      </span>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent alignItemWithTrigger={false}>
                      <SelectGroup>
                        {resolutionItems.map((item) => (
                          <SelectItem key={item.value} value={item.value}>
                            {item.label}
                          </SelectItem>
                        ))}
                      </SelectGroup>
                    </SelectContent>
                  </Select>
                </>
              ) : (
                <>
                  <Select
                    items={imageSizeItems}
                    value={state.imageSize}
                    onValueChange={(value) => {
                      if (value) props.onImageSizeChange(value)
                    }}
                  >
                    <SelectTrigger aria-label={t('Image size')} size='sm'>
                      <span className='text-muted-foreground text-xs'>
                        {t('Size')}
                      </span>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent alignItemWithTrigger={false}>
                      <SelectGroup>
                        {imageSizeItems.map((item) => (
                          <SelectItem key={item.value} value={item.value}>
                            {item.label}
                          </SelectItem>
                        ))}
                      </SelectGroup>
                    </SelectContent>
                  </Select>

                  <Select
                    items={imageCountItems}
                    value={String(state.imageCount)}
                    onValueChange={(value) => {
                      if (!value) return
                      const parsed = Number(value)
                      if (Number.isInteger(parsed) && parsed > 0) {
                        props.onImageCountChange(parsed)
                      }
                    }}
                  >
                    <SelectTrigger aria-label={t('Image count')} size='sm'>
                      <span className='text-muted-foreground text-xs'>
                        {t('Count')}
                      </span>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent alignItemWithTrigger={false}>
                      <SelectGroup>
                        {imageCountItems.map((item) => (
                          <SelectItem key={item.value} value={item.value}>
                            {item.label}
                          </SelectItem>
                        ))}
                      </SelectGroup>
                    </SelectContent>
                  </Select>

                  <Select
                    items={imageQualityItems}
                    value={state.imageQuality}
                    onValueChange={(value) => {
                      if (value) props.onImageQualityChange(value)
                    }}
                  >
                    <SelectTrigger aria-label={t('Image quality')} size='sm'>
                      <span className='text-muted-foreground text-xs'>
                        {t('Quality')}
                      </span>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent alignItemWithTrigger={false}>
                      <SelectGroup>
                        {imageQualityItems.map((item) => (
                          <SelectItem key={item.value} value={item.value}>
                            {item.label}
                          </SelectItem>
                        ))}
                      </SelectGroup>
                    </SelectContent>
                  </Select>
                </>
              )}
            </div>

            <div className='ml-auto flex items-center gap-2'>
              {engineBadgeText && (
                <span className='text-muted-foreground hidden items-center gap-1 text-xs md:inline-flex'>
                  <Zap className='size-3.5 text-amber-500' aria-hidden='true' />
                  <span>{engineBadgeText}</span>
                </span>
              )}

              <Button
                type='submit'
                size='sm'
                disabled={!canSubmit}
                className={cn('min-w-28 gap-1.5')}
              >
                {props.isSubmitting ? (
                  <Loader2 className='size-4 animate-spin' aria-hidden='true' />
                ) : (
                  <Sparkles className='size-4' aria-hidden='true' />
                )}
                <span>{submitLabel}</span>
              </Button>
            </div>
          </div>
        </div>
      </form>
    </div>
  )
}
