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
import { useQuery, useQueryClient } from '@tanstack/react-query'
import {
  useCallback,
  useDeferredValue,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { fetchTokenKey, getApiKeys } from '@/features/keys/api'
import type { ApiKey } from '@/features/keys/types'
import { handleServerError } from '@/lib/handle-server-error'

import {
  createStudioGroup,
  createStudioItem,
  deleteStudioGroup,
  deleteStudioItem,
  getStudioCatalog,
  getStudioGroups,
  getStudioItems,
  submitStudioImageGeneration,
  submitStudioVideoGeneration,
  syncStudioItem,
  updateStudioGroup,
  updateStudioItem,
} from './api'
import { StudioComposer } from './components/studio-composer'
import { StudioGallery } from './components/studio-gallery'
import {
  CreateStudioGroupDialog,
  ManageStudioGroupsDialog,
} from './components/studio-group-dialogs'
import { StudioPreviewDialog } from './components/studio-preview-dialog'
import { StudioTopBar } from './components/studio-top-bar'
import {
  DEFAULT_IMAGE_QUALITIES,
  DEFAULT_IMAGE_SIZES,
  DEFAULT_VIDEO_DURATIONS,
  DEFAULT_VIDEO_RATIOS,
  DEFAULT_VIDEO_RESOLUTIONS,
  IMAGE_INSPIRATIONS,
  STUDIO_MAX_REFERENCE_IMAGES,
  STUDIO_RETENTION_DAYS,
  VIDEO_INSPIRATIONS,
} from './constants'
import type {
  StudioCatalogModel,
  StudioComposerState,
  StudioGridDensity,
  StudioGroupFilter,
  StudioImageMode,
  StudioItem,
  StudioKind,
  StudioReferenceAsset,
  StudioReferenceSlot,
  StudioVideoMode,
} from './types'

const PAGE_SIZE = 24
const POLL_INTERVAL_MS = 3000

function filterModelsForToken(
  models: StudioCatalogModel[],
  token: ApiKey | null
): StudioCatalogModel[] {
  if (!token) return models

  let filtered = models
  if (token.model_limits_enabled && token.model_limits) {
    const allowed = new Set(
      token.model_limits
        .split(',')
        .map((entry) => entry.trim())
        .filter(Boolean)
    )
    if (allowed.size > 0) {
      filtered = filtered.filter((item) => allowed.has(item.model_name))
    }
  }

  const tokenGroup = token.group?.trim() || ''
  if (tokenGroup && tokenGroup !== 'auto') {
    const groupMatched = filtered.filter(
      (item) =>
        item.enable_groups.length === 0 ||
        item.enable_groups.includes(tokenGroup)
    )
    if (groupMatched.length > 0) {
      filtered = groupMatched
    }
  } else if (tokenGroup === 'auto' && token.auto_groups?.length) {
    const autoSet = new Set(token.auto_groups)
    const autoMatched = filtered.filter(
      (item) =>
        item.enable_groups.length === 0 ||
        item.enable_groups.some((group) => autoSet.has(group))
    )
    if (autoMatched.length > 0) {
      filtered = autoMatched
    }
  }

  return filtered
}

function revokeAssetUrl(asset: StudioReferenceAsset) {
  if (asset.previewUrl.startsWith('blob:')) {
    URL.revokeObjectURL(asset.previewUrl)
  }
}

function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.addEventListener('load', () => {
      if (typeof reader.result === 'string') {
        resolve(reader.result)
      } else {
        reject(new Error('Failed to encode image'))
      }
    })
    reader.addEventListener('error', () =>
      reject(new Error('Failed to encode image'))
    )
    reader.readAsDataURL(blob)
  })
}

export type StudioProps = {
  initialPrompt?: string
  initialModel?: string
  initialKind?: StudioKind
}

export function Studio(props: StudioProps = {}) {
  const { t } = useTranslation()
  const queryClient = useQueryClient()

  const [selectedGroup, setSelectedGroup] = useState<StudioGroupFilter>('all')
  const [selectedTokenId, setSelectedTokenId] = useState<number | null>(null)
  const [kindFilter, setKindFilter] = useState<'all' | StudioKind>('all')
  const [favoritesOnly, setFavoritesOnly] = useState(false)
  const [keyword, setKeyword] = useState('')
  const deferredKeyword = useDeferredValue(keyword)
  const [gridDensity, setGridDensity] =
    useState<StudioGridDensity>('comfortable')
  const [page, setPage] = useState(1)

  const [createGroupOpen, setCreateGroupOpen] = useState(false)
  const [manageGroupsOpen, setManageGroupsOpen] = useState(false)
  const [isGroupMutating, setIsGroupMutating] = useState(false)
  const [previewItem, setPreviewItem] = useState<StudioItem | null>(null)
  const [isSubmitting, setIsSubmitting] = useState(false)
  const [inspirationIndex, setInspirationIndex] = useState(0)

  const [composer, setComposer] = useState<StudioComposerState>({
    kind: props.initialKind ?? 'video',
    videoMode: 'omni_reference',
    imageMode: 'text_to_image',
    series: '',
    model: props.initialModel ?? '',
    prompt: props.initialPrompt ?? '',
    duration: DEFAULT_VIDEO_DURATIONS[0],
    aspectRatio: DEFAULT_VIDEO_RATIOS[0],
    resolution: DEFAULT_VIDEO_RESOLUTIONS[0],
    imageSize: DEFAULT_IMAGE_SIZES[0],
    imageQuality: DEFAULT_IMAGE_QUALITIES[0],
    imageCount: 1,
    shareToPlaza: false,
    references: [],
  })

  useEffect(() => {
    if (!props.initialPrompt && !props.initialModel && !props.initialKind) {
      return
    }
    setComposer((prev) => ({
      ...prev,
      kind: props.initialKind ?? prev.kind,
      prompt: props.initialPrompt ?? prev.prompt,
      model: props.initialModel ?? prev.model,
    }))
  }, [props.initialKind, props.initialModel, props.initialPrompt])

  const promptInputRef = useRef<HTMLTextAreaElement | null>(null)
  const tokenKeyCacheRef = useRef<Map<number, string>>(new Map())
  const referencesRef = useRef<StudioReferenceAsset[]>(composer.references)
  referencesRef.current = composer.references

  useEffect(() => {
    return () => {
      for (const asset of referencesRef.current) {
        revokeAssetUrl(asset)
      }
    }
  }, [])

  const catalogQuery = useQuery({
    queryKey: ['studio-catalog'],
    queryFn: getStudioCatalog,
    staleTime: 60_000,
  })

  const groupsQuery = useQuery({
    queryKey: ['studio-groups'],
    queryFn: getStudioGroups,
    staleTime: 30_000,
  })

  const apiKeysQuery = useQuery({
    queryKey: ['studio-api-keys'],
    queryFn: () => getApiKeys({ p: 1, size: 100 }),
    staleTime: 60_000,
  })

  const itemsQuery = useQuery({
    queryKey: [
      'studio-items',
      selectedGroup,
      kindFilter,
      favoritesOnly,
      deferredKeyword,
      page,
    ],
    queryFn: () =>
      getStudioItems({
        groupId: selectedGroup,
        kind: kindFilter,
        favorite: favoritesOnly,
        keyword: deferredKeyword,
        page,
        pageSize: PAGE_SIZE,
      }),
  })

  const apiKeys = useMemo(
    () => apiKeysQuery.data?.data?.items ?? [],
    [apiKeysQuery.data]
  )
  const enabledKeys = useMemo(
    () => apiKeys.filter((item) => item.status === 1),
    [apiKeys]
  )

  const resolvedTokenId = useMemo(() => {
    if (
      selectedTokenId !== null &&
      enabledKeys.some((item) => item.id === selectedTokenId)
    ) {
      return selectedTokenId
    }
    return enabledKeys[0]?.id ?? null
  }, [enabledKeys, selectedTokenId])

  const selectedToken = useMemo(
    () => enabledKeys.find((item) => item.id === resolvedTokenId) ?? null,
    [enabledKeys, resolvedTokenId]
  )

  const rawModels = useMemo(() => {
    if (!catalogQuery.data) return []
    return composer.kind === 'video'
      ? catalogQuery.data.video_models
      : catalogQuery.data.image_models
  }, [catalogQuery.data, composer.kind])

  const activeModels = useMemo(
    () => filterModelsForToken(rawModels, selectedToken),
    [rawModels, selectedToken]
  )

  const seriesList = useMemo(() => {
    const seen = new Set<string>()
    const list: string[] = []
    for (const model of activeModels) {
      if (!seen.has(model.series)) {
        seen.add(model.series)
        list.push(model.series)
      }
    }
    return list
  }, [activeModels])

  const effectiveSeries = useMemo(() => {
    if (composer.series && seriesList.includes(composer.series)) {
      return composer.series
    }
    if (composer.model) {
      const matched = activeModels.find(
        (item) => item.model_name === composer.model
      )
      if (matched) return matched.series
    }
    return seriesList[0] ?? ''
  }, [activeModels, composer.model, composer.series, seriesList])

  const modelsInSeries = useMemo(
    () => activeModels.filter((item) => item.series === effectiveSeries),
    [activeModels, effectiveSeries]
  )

  const effectiveModelName = useMemo(() => {
    if (
      composer.model &&
      modelsInSeries.some((item) => item.model_name === composer.model)
    ) {
      return composer.model
    }
    return modelsInSeries[0]?.model_name ?? ''
  }, [composer.model, modelsInSeries])

  const selectedCatalogModel = useMemo(
    () =>
      activeModels.find((item) => item.model_name === effectiveModelName) ??
      null,
    [activeModels, effectiveModelName]
  )

  const resolvedComposerState = useMemo<StudioComposerState>(() => {
    const durations = selectedCatalogModel?.durations?.length
      ? selectedCatalogModel.durations
      : DEFAULT_VIDEO_DURATIONS
    const ratios = selectedCatalogModel?.aspect_ratios?.length
      ? selectedCatalogModel.aspect_ratios
      : DEFAULT_VIDEO_RATIOS
    const resolutions = selectedCatalogModel?.resolutions?.length
      ? selectedCatalogModel.resolutions
      : DEFAULT_VIDEO_RESOLUTIONS
    const sizes = selectedCatalogModel?.sizes?.length
      ? selectedCatalogModel.sizes
      : DEFAULT_IMAGE_SIZES
    const qualities = selectedCatalogModel?.qualities?.length
      ? selectedCatalogModel.qualities
      : DEFAULT_IMAGE_QUALITIES
    const maxCount = selectedCatalogModel?.max_count || 4

    const supportsFirstLast = selectedCatalogModel
      ? selectedCatalogModel.modes.includes('first_last_frame')
      : false
    const effectiveVideoMode: StudioVideoMode =
      composer.videoMode === 'first_last_frame' && !supportsFirstLast
        ? 'omni_reference'
        : composer.videoMode

    return {
      ...composer,
      videoMode: effectiveVideoMode,
      series: effectiveSeries,
      model: effectiveModelName,
      duration: durations.includes(composer.duration)
        ? composer.duration
        : durations[0],
      aspectRatio: ratios.includes(composer.aspectRatio)
        ? composer.aspectRatio
        : ratios[0],
      resolution: resolutions.includes(composer.resolution)
        ? composer.resolution
        : resolutions[0],
      imageSize: sizes.includes(composer.imageSize)
        ? composer.imageSize
        : sizes[0],
      imageQuality: qualities.includes(composer.imageQuality)
        ? composer.imageQuality
        : qualities[0],
      imageCount: Math.min(composer.imageCount, maxCount),
    }
  }, [composer, effectiveModelName, effectiveSeries, selectedCatalogModel])

  const items = useMemo(
    () => itemsQuery.data?.items ?? [],
    [itemsQuery.data?.items]
  )
  const pendingTaskIds = useMemo(
    () =>
      items
        .filter(
          (item) =>
            (item.status === 'queued' || item.status === 'in_progress') &&
            Boolean(item.task_id)
        )
        .map((item) => item.id),
    [items]
  )

  const pendingKey = pendingTaskIds.join(',')
  const isPollingRef = useRef(false)

  useEffect(() => {
    if (!pendingKey) return
    const ids = pendingKey.split(',').map(Number)

    const timer = window.setInterval(() => {
      if (isPollingRef.current) return
      isPollingRef.current = true
      void (async () => {
        try {
          let changed = false
          for (const id of ids) {
            const updated = await syncStudioItem(id)
            const current = items.find((entry) => entry.id === id)
            if (
              !current ||
              current.status !== updated.status ||
              current.progress !== updated.progress ||
              current.media.length !== updated.media.length ||
              current.fail_reason !== updated.fail_reason
            ) {
              changed = true
            }
          }
          if (changed) {
            await queryClient.invalidateQueries({ queryKey: ['studio-items'] })
            await queryClient.invalidateQueries({ queryKey: ['studio-groups'] })
          }
        } catch {
          // Ignore transient polling failures; user can manually refresh/sync
        } finally {
          isPollingRef.current = false
        }
      })()
    }, POLL_INTERVAL_MS)

    return () => window.clearInterval(timer)
  }, [pendingKey, items, queryClient])

  const resolveBearerKey = useCallback(
    async (token: ApiKey): Promise<string> => {
      const cached = tokenKeyCacheRef.current.get(token.id)
      if (cached) return cached

      const response = await fetchTokenKey(token.id)
      if (!response.success || !response.data?.key) {
        throw new Error(response.message || t('Failed to retrieve API key'))
      }
      tokenKeyCacheRef.current.set(token.id, response.data.key)
      return response.data.key
    },
    [t]
  )

  const invalidateStudioData = useCallback(async () => {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ['studio-items'] }),
      queryClient.invalidateQueries({ queryKey: ['studio-groups'] }),
    ])
  }, [queryClient])

  const handleSubmit = async () => {
    const state = resolvedComposerState
    const trimmedPrompt = state.prompt.trim()
    if (!trimmedPrompt) {
      toast.error(t('Please enter a prompt first.'))
      return
    }
    if (!selectedToken) {
      toast.error(t('Please select or create an enabled API key first.'))
      return
    }
    if (!state.model) {
      toast.error(t('No available model for the current selection.'))
      return
    }

    const targetGroupId = selectedGroup === 'all' ? 0 : selectedGroup
    const vendorLabel =
      selectedCatalogModel?.vendor_name || state.series || state.model

    setIsSubmitting(true)
    try {
      const apiKey = await resolveBearerKey(selectedToken)

      if (state.kind === 'video') {
        const supportsVideoRef = Boolean(
          selectedCatalogModel?.supports_reference_video
        )
        const supportsAudioRef = Boolean(
          selectedCatalogModel?.supports_reference_audio
        )
        const maxVideoImages = selectedCatalogModel?.max_reference_images || 1
        let imageRefCount = 0
        const videoReferences =
          state.videoMode === 'text_to_video'
            ? []
            : state.references.filter((ref) => {
                if (ref.slot === 'video') return supportsVideoRef
                if (ref.slot === 'audio') return supportsAudioRef
                if (ref.slot === 'first_frame' || ref.slot === 'last_frame') {
                  return state.videoMode === 'first_last_frame'
                }
                if (ref.slot === 'image') {
                  if (imageRefCount >= maxVideoImages) return false
                  imageRefCount += 1
                  return true
                }
                return false
              })
        const result = await submitStudioVideoGeneration({
          apiKey,
          model: state.model,
          mode: state.videoMode,
          prompt: trimmedPrompt,
          duration: state.duration,
          aspectRatio: state.aspectRatio,
          resolution: state.resolution,
          references: videoReferences,
        })

        await createStudioItem({
          group_id: targetGroupId,
          kind: 'video',
          mode: state.videoMode,
          model: state.model,
          vendor: vendorLabel,
          token_id: selectedToken.id,
          token_name: selectedToken.name,
          prompt: trimmedPrompt,
          params: {
            duration: `${state.duration}s`,
            aspect_ratio: state.aspectRatio,
            resolution: state.resolution,
          },
          task_id: result.taskId,
          status: result.status,
          progress: result.progress,
          shared_to_plaza: state.shareToPlaza,
        })

        setPage(1)
        await invalidateStudioData()
        await queryClient.invalidateQueries({ queryKey: ['studio-plaza'] })
        toast.success(
          state.shareToPlaza
            ? t('Video generation submitted and queued for Video Plaza')
            : t('Video generation task submitted')
        )
      } else {
        const imageReferences =
          state.imageMode === 'image_to_image' ? state.references : []
        const pendingItem = await createStudioItem({
          group_id: targetGroupId,
          kind: 'image',
          mode: state.imageMode,
          model: state.model,
          vendor: vendorLabel,
          token_id: selectedToken.id,
          token_name: selectedToken.name,
          prompt: trimmedPrompt,
          params: {
            size: state.imageSize,
            quality: state.imageQuality,
            count: state.imageCount,
          },
          status: 'in_progress',
        })

        setPage(1)
        await invalidateStudioData()

        try {
          const media = await submitStudioImageGeneration({
            apiKey,
            model: state.model,
            prompt: trimmedPrompt,
            size: state.imageSize,
            quality: state.imageQuality,
            count: state.imageCount,
            references: imageReferences,
          })

          await updateStudioItem(pendingItem.id, {
            status: 'succeeded',
            media,
          })
          await invalidateStudioData()
          toast.success(t('Image generation completed'))
        } catch (generationError) {
          const reason =
            generationError instanceof Error
              ? generationError.message
              : t('Image generation failed')
          await updateStudioItem(pendingItem.id, {
            status: 'failed',
            fail_reason: reason,
          })
          await invalidateStudioData()
          throw generationError
        }
      }
    } catch (error) {
      handleServerError(error, t('Generation request failed'))
    } finally {
      setIsSubmitting(false)
    }
  }

  const handleCreateGroup = async (data: {
    name: string
    description: string
  }) => {
    setIsGroupMutating(true)
    try {
      const created = await createStudioGroup(data)
      await queryClient.invalidateQueries({ queryKey: ['studio-groups'] })
      setSelectedGroup(created.id)
      setPage(1)
      setCreateGroupOpen(false)
      toast.success(t('Group created'))
    } catch (error) {
      handleServerError(error, t('Failed to create group'))
    } finally {
      setIsGroupMutating(false)
    }
  }

  const handleUpdateGroup = async (
    id: number,
    data: { name: string; description: string }
  ) => {
    setIsGroupMutating(true)
    try {
      await updateStudioGroup(id, data)
      await queryClient.invalidateQueries({ queryKey: ['studio-groups'] })
      toast.success(t('Group updated'))
    } catch (error) {
      handleServerError(error, t('Failed to update group'))
    } finally {
      setIsGroupMutating(false)
    }
  }

  const handleDeleteGroup = async (id: number) => {
    setIsGroupMutating(true)
    try {
      await deleteStudioGroup(id)
      if (selectedGroup === id) {
        setSelectedGroup('all')
        setPage(1)
      }
      await invalidateStudioData()
      toast.success(t('Group deleted'))
    } catch (error) {
      handleServerError(error, t('Failed to delete group'))
    } finally {
      setIsGroupMutating(false)
    }
  }

  const handleToggleFavorite = async (item: StudioItem) => {
    try {
      const updated = await updateStudioItem(item.id, {
        favorite: !item.favorite,
      })
      if (previewItem?.id === item.id) {
        setPreviewItem(updated)
      }
      await queryClient.invalidateQueries({ queryKey: ['studio-items'] })
    } catch (error) {
      handleServerError(error, t('Failed to update favorite status'))
    }
  }

  const handleToggleShareToPlaza = async (item: StudioItem) => {
    const nextShared = !item.shared_to_plaza
    try {
      const updated = await updateStudioItem(item.id, {
        shared_to_plaza: nextShared,
      })
      if (previewItem?.id === item.id) {
        setPreviewItem(updated)
      }
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['studio-items'] }),
        queryClient.invalidateQueries({ queryKey: ['studio-plaza'] }),
      ])
      toast.success(
        nextShared ? t('Shared to Video Plaza') : t('Removed from Video Plaza')
      )
    } catch (error) {
      handleServerError(error, t('Failed to update Video Plaza sharing'))
    }
  }

  const handleMoveToGroup = async (item: StudioItem, groupId: number) => {
    try {
      await updateStudioItem(item.id, { group_id: groupId })
      await invalidateStudioData()
      toast.success(t('Moved to group'))
    } catch (error) {
      handleServerError(error, t('Failed to move record'))
    }
  }

  const handleSyncItem = async (item: StudioItem) => {
    try {
      const updated = await syncStudioItem(item.id)
      if (previewItem?.id === item.id) {
        setPreviewItem(updated)
      }
      await invalidateStudioData()
    } catch (error) {
      handleServerError(error, t('Failed to sync task status'))
    }
  }

  const handleDeleteItem = async (item: StudioItem) => {
    try {
      await deleteStudioItem(item.id)
      if (previewItem?.id === item.id) {
        setPreviewItem(null)
      }
      await invalidateStudioData()
      toast.success(t('Record deleted'))
    } catch (error) {
      handleServerError(error, t('Failed to delete record'))
    }
  }

  const handleAddReferences = (assets: StudioReferenceAsset[]) => {
    const maxImages =
      selectedCatalogModel?.max_reference_images ||
      (composer.kind === 'image' ? STUDIO_MAX_REFERENCE_IMAGES : 1)
    setComposer((prev) => {
      const next = [...prev.references]
      for (const incoming of assets) {
        if (incoming.slot === 'image') {
          if (maxImages === 1) {
            for (let i = next.length - 1; i >= 0; i -= 1) {
              if (next[i].slot === 'image') {
                revokeAssetUrl(next[i])
                next.splice(i, 1)
              }
            }
            next.push(incoming)
            continue
          }
          const currentImageCount = next.filter(
            (ref) => ref.slot === 'image'
          ).length
          if (currentImageCount < maxImages) {
            next.push(incoming)
          } else {
            revokeAssetUrl(incoming)
          }
          continue
        }
        for (let i = next.length - 1; i >= 0; i -= 1) {
          if (next[i].slot === incoming.slot) {
            revokeAssetUrl(next[i])
            next.splice(i, 1)
          }
        }
        next.push(incoming)
      }
      return { ...prev, references: next }
    })
  }

  const handleRemoveReference = (id: string) => {
    setComposer((prev) => {
      const target = prev.references.find((ref) => ref.id === id)
      if (target) revokeAssetUrl(target)
      return {
        ...prev,
        references: prev.references.filter((ref) => ref.id !== id),
      }
    })
  }

  const handleResetComposer = () => {
    setComposer((prev) => {
      for (const asset of prev.references) {
        revokeAssetUrl(asset)
      }
      return {
        ...prev,
        prompt: '',
        references: [],
      }
    })
  }

  const handleNewSession = () => {
    handleResetComposer()
    setKeyword('')
    setFavoritesOnly(false)
    setKindFilter('all')
    setPage(1)
    promptInputRef.current?.focus()
  }

  const handleApplyInspiration = (promptText: string) => {
    setComposer((prev) => ({ ...prev, prompt: promptText }))
    promptInputRef.current?.focus()
  }

  const handleRandomInspiration = () => {
    const list =
      composer.kind === 'video' ? VIDEO_INSPIRATIONS : IMAGE_INSPIRATIONS
    const picked = list[inspirationIndex % list.length]
    setInspirationIndex((prev) => prev + 1)
    handleApplyInspiration(t(picked.promptKey))
  }

  const handleReusePrompt = (item: StudioItem) => {
    setComposer((prev) => {
      let nextVideoMode: StudioVideoMode = prev.videoMode
      let nextImageMode: StudioImageMode = prev.imageMode
      if (
        item.kind === 'video' &&
        (item.mode === 'omni_reference' ||
          item.mode === 'first_last_frame' ||
          item.mode === 'text_to_video')
      ) {
        nextVideoMode = item.mode
      }
      if (
        item.kind === 'image' &&
        (item.mode === 'text_to_image' || item.mode === 'image_to_image')
      ) {
        nextImageMode = item.mode
      }

      const catalogList =
        item.kind === 'video'
          ? (catalogQuery.data?.video_models ?? [])
          : (catalogQuery.data?.image_models ?? [])
      const matchedModel = catalogList.find(
        (entry) => entry.model_name === item.model
      )

      return {
        ...prev,
        kind: item.kind,
        videoMode: nextVideoMode,
        imageMode: nextImageMode,
        series: matchedModel?.series ?? prev.series,
        model: matchedModel?.model_name ?? prev.model,
        prompt: item.prompt,
      }
    })
    promptInputRef.current?.focus()
    toast.success(t('Prompt loaded into composer'))
  }

  const handleUseAsReference = async (
    url: string,
    label: string,
    slot: StudioReferenceSlot = 'image'
  ) => {
    const applyReferenceMode = () => {
      setComposer((prev) => {
        if (prev.kind === 'video') {
          const nextVideoMode: StudioVideoMode =
            slot === 'first_frame' || slot === 'last_frame'
              ? 'first_last_frame'
              : 'omni_reference'
          return { ...prev, videoMode: nextVideoMode }
        }
        return { ...prev, imageMode: 'image_to_image' }
      })
    }

    try {
      const response = await fetch(url, { credentials: 'include' })
      if (!response.ok) {
        throw new Error(`HTTP ${response.status}`)
      }
      const blob = await response.blob()
      const mimeType = blob.type || 'image/png'
      const file = new File([blob], label, { type: mimeType })
      const dataUrl = await blobToDataUrl(blob)
      const previewUrl =
        typeof URL.createObjectURL === 'function'
          ? URL.createObjectURL(blob)
          : dataUrl

      const asset: StudioReferenceAsset = {
        id: `ref-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
        slot,
        name: label,
        mimeType,
        previewUrl,
        dataUrl,
        file,
        remoteUrl: url,
      }

      handleAddReferences([asset])
      applyReferenceMode()
      promptInputRef.current?.focus()
      toast.success(t('Added to reference assets'))
    } catch {
      const fallbackAsset: StudioReferenceAsset = {
        id: `ref-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
        slot,
        name: label,
        mimeType: 'image/png',
        previewUrl: url,
        remoteUrl: url,
      }
      handleAddReferences([fallbackAsset])
      applyReferenceMode()
      promptInputRef.current?.focus()
      toast.success(t('Added to reference assets'))
    }
  }

  const groups = groupsQuery.data?.groups ?? []
  const defaultCount = groupsQuery.data?.default_count ?? 0
  const totalCount = groupsQuery.data?.total_count ?? 0
  const retentionDays =
    itemsQuery.data?.retention_days ??
    catalogQuery.data?.retention_days ??
    STUDIO_RETENTION_DAYS

  return (
    <div className='studio-workspace relative flex size-full min-h-0 flex-col overflow-hidden'>
      <StudioTopBar
        groups={groups}
        defaultCount={defaultCount}
        totalCount={totalCount}
        selectedGroup={selectedGroup}
        onSelectGroup={(group) => {
          setSelectedGroup(group)
          setPage(1)
        }}
        onOpenCreateGroup={() => setCreateGroupOpen(true)}
        onOpenManageGroups={() => setManageGroupsOpen(true)}
        apiKeys={apiKeys}
        isLoadingKeys={apiKeysQuery.isLoading}
        selectedTokenId={resolvedTokenId}
        onSelectToken={(tokenId) => setSelectedTokenId(tokenId)}
        retentionDays={retentionDays}
      />

      <StudioGallery
        items={items}
        total={itemsQuery.data?.total ?? 0}
        favoriteTotal={itemsQuery.data?.favorite_total ?? 0}
        groups={groups}
        activeKind={resolvedComposerState.kind}
        kindFilter={kindFilter}
        favoritesOnly={favoritesOnly}
        keyword={keyword}
        gridDensity={gridDensity}
        isLoading={itemsQuery.isLoading}
        isRefreshing={itemsQuery.isFetching}
        page={page}
        pageSize={PAGE_SIZE}
        retentionDays={retentionDays}
        onKindFilterChange={(nextKind) => {
          setKindFilter(nextKind)
          setPage(1)
        }}
        onFavoritesOnlyChange={(nextFav) => {
          setFavoritesOnly(nextFav)
          setPage(1)
        }}
        onKeywordChange={(nextKeyword) => {
          setKeyword(nextKeyword)
          setPage(1)
        }}
        onGridDensityChange={setGridDensity}
        onRefresh={() => void invalidateStudioData()}
        onNewSession={handleNewSession}
        onPageChange={setPage}
        onApplyInspiration={handleApplyInspiration}
        onPreview={setPreviewItem}
        onToggleFavorite={(item) => void handleToggleFavorite(item)}
        onToggleShareToPlaza={(item) => void handleToggleShareToPlaza(item)}
        onReusePrompt={handleReusePrompt}
        onUseAsReference={(url, label) => void handleUseAsReference(url, label)}
        onMoveToGroup={(item, groupId) => void handleMoveToGroup(item, groupId)}
        onSyncItem={(item) => void handleSyncItem(item)}
        onDeleteItem={handleDeleteItem}
      />

      <StudioComposer
        state={resolvedComposerState}
        models={activeModels}
        seriesList={seriesList}
        selectedModel={selectedCatalogModel}
        isCatalogLoading={catalogQuery.isLoading}
        isSubmitting={isSubmitting}
        hasApiKey={selectedToken !== null}
        promptInputRef={promptInputRef}
        onKindChange={(kind) =>
          setComposer((prev) => ({
            ...prev,
            kind,
            series: '',
            model: '',
            shareToPlaza: kind === 'video' ? prev.shareToPlaza : false,
          }))
        }
        onVideoModeChange={(videoMode) =>
          setComposer((prev) => ({ ...prev, videoMode }))
        }
        onImageModeChange={(imageMode) =>
          setComposer((prev) => ({ ...prev, imageMode }))
        }
        onSeriesChange={(series) =>
          setComposer((prev) => ({ ...prev, series, model: '' }))
        }
        onModelChange={(model) => setComposer((prev) => ({ ...prev, model }))}
        onPromptChange={(prompt) =>
          setComposer((prev) => ({ ...prev, prompt }))
        }
        onDurationChange={(duration) =>
          setComposer((prev) => ({ ...prev, duration }))
        }
        onAspectRatioChange={(aspectRatio) =>
          setComposer((prev) => ({ ...prev, aspectRatio }))
        }
        onResolutionChange={(resolution) =>
          setComposer((prev) => ({ ...prev, resolution }))
        }
        onImageSizeChange={(imageSize) =>
          setComposer((prev) => ({ ...prev, imageSize }))
        }
        onImageQualityChange={(imageQuality) =>
          setComposer((prev) => ({ ...prev, imageQuality }))
        }
        onImageCountChange={(imageCount) =>
          setComposer((prev) => ({ ...prev, imageCount }))
        }
        onShareToPlazaChange={(shareToPlaza) =>
          setComposer((prev) => ({ ...prev, shareToPlaza }))
        }
        onAddReferences={handleAddReferences}
        onDropGalleryImage={(itemId, slot) => {
          const matched = items.find((entry) => entry.id === itemId)
          const media = matched?.media[0]
          if (matched && media?.kind === 'image' && media.url) {
            void handleUseAsReference(
              media.url,
              `${matched.model}-${matched.id}.png`,
              slot
            )
          }
        }}
        onRemoveReference={handleRemoveReference}
        onRandomInspiration={handleRandomInspiration}
        onReset={handleResetComposer}
        onSubmit={() => void handleSubmit()}
      />

      <CreateStudioGroupDialog
        open={createGroupOpen}
        onOpenChange={setCreateGroupOpen}
        isSubmitting={isGroupMutating}
        onSubmit={handleCreateGroup}
      />

      <ManageStudioGroupsDialog
        open={manageGroupsOpen}
        onOpenChange={setManageGroupsOpen}
        groups={groups}
        isSubmitting={isGroupMutating}
        onUpdate={handleUpdateGroup}
        onDelete={handleDeleteGroup}
      />

      <StudioPreviewDialog
        item={previewItem}
        onOpenChange={(open) => {
          if (!open) setPreviewItem(null)
        }}
        onToggleFavorite={(item) => void handleToggleFavorite(item)}
        onToggleShareToPlaza={(item) => void handleToggleShareToPlaza(item)}
        onReusePrompt={handleReusePrompt}
        onUseAsReference={(url, label) => void handleUseAsReference(url, label)}
      />
    </div>
  )
}
