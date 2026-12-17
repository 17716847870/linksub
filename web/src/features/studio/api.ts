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
import { api } from '@/lib/api'
import { requireServerSuccess } from '@/lib/server-error-message'

import type {
  StudioCatalogResponse,
  StudioGroup,
  StudioGroupsResponse,
  StudioItem,
  StudioItemsResponse,
  StudioKind,
  StudioMediaAsset,
  StudioPlazaResponse,
  StudioReferenceAsset,
} from './types'

type ServerResponse<T> = {
  success: boolean
  message?: string
  data: T
}

export async function getStudioCatalog(
  tokenId?: number | null
): Promise<StudioCatalogResponse> {
  const suffix =
    typeof tokenId === 'number' && tokenId > 0 ? `?token_id=${tokenId}` : ''
  const res = await api.get<ServerResponse<StudioCatalogResponse>>(
    `/api/studio/catalog${suffix}`
  )
  return requireServerSuccess(res.data).data
}

export async function getStudioGroups(): Promise<StudioGroupsResponse> {
  const res =
    await api.get<ServerResponse<StudioGroupsResponse>>('/api/studio/groups')
  return requireServerSuccess(res.data).data
}

export async function createStudioGroup(data: {
  name: string
  description?: string
}): Promise<StudioGroup> {
  const res = await api.post<ServerResponse<StudioGroup>>(
    '/api/studio/groups',
    data
  )
  return requireServerSuccess(res.data).data
}

export async function updateStudioGroup(
  id: number,
  data: { name: string; description?: string }
): Promise<StudioGroup> {
  const res = await api.put<ServerResponse<StudioGroup>>(
    `/api/studio/groups/${id}`,
    data
  )
  return requireServerSuccess(res.data).data
}

export async function deleteStudioGroup(id: number): Promise<void> {
  const res = await api.delete<ServerResponse<unknown>>(
    `/api/studio/groups/${id}`
  )
  requireServerSuccess(res.data)
}

export async function getStudioItems(params: {
  groupId?: 'all' | number
  kind?: 'all' | StudioKind
  favorite?: boolean
  keyword?: string
  page?: number
  pageSize?: number
}): Promise<StudioItemsResponse> {
  const query = new URLSearchParams()
  if (params.groupId !== undefined && params.groupId !== 'all') {
    query.set('group_id', String(params.groupId))
  }
  if (params.kind && params.kind !== 'all') {
    query.set('kind', params.kind)
  }
  if (params.favorite) {
    query.set('favorite', 'true')
  }
  if (params.keyword?.trim()) {
    query.set('keyword', params.keyword.trim())
  }
  if (params.page && params.page > 1) {
    query.set('p', String(params.page))
  }
  if (params.pageSize) {
    query.set('page_size', String(params.pageSize))
  }
  const suffix = query.toString() ? `?${query.toString()}` : ''
  const res = await api.get<ServerResponse<StudioItemsResponse>>(
    `/api/studio/items${suffix}`
  )
  return requireServerSuccess(res.data).data
}

export async function createStudioItem(data: {
  group_id: number
  kind: StudioKind
  mode: string
  model: string
  vendor?: string
  token_id: number
  token_name?: string
  prompt: string
  params?: Record<string, unknown>
  task_id?: string
  status?: string
  progress?: string
  fail_reason?: string
  media?: StudioMediaAsset[]
  shared_to_plaza?: boolean
}): Promise<StudioItem> {
  const res = await api.post<ServerResponse<StudioItem>>(
    '/api/studio/items',
    data
  )
  return requireServerSuccess(res.data).data
}

export async function updateStudioItem(
  id: number,
  data: {
    group_id?: number
    favorite?: boolean
    shared_to_plaza?: boolean
    task_id?: string
    status?: string
    progress?: string
    fail_reason?: string
    media?: StudioMediaAsset[]
  }
): Promise<StudioItem> {
  const res = await api.patch<ServerResponse<StudioItem>>(
    `/api/studio/items/${id}`,
    data
  )
  return requireServerSuccess(res.data).data
}

export async function syncStudioItem(id: number): Promise<StudioItem> {
  const res = await api.post<ServerResponse<StudioItem>>(
    `/api/studio/items/${id}/sync`
  )
  return requireServerSuccess(res.data).data
}

export async function deleteStudioItem(id: number): Promise<void> {
  const res = await api.delete<ServerResponse<unknown>>(
    `/api/studio/items/${id}`
  )
  requireServerSuccess(res.data)
}

export async function getStudioPlazaVideos(params: {
  mine?: boolean
  model?: string
  keyword?: string
  page?: number
  pageSize?: number
}): Promise<StudioPlazaResponse> {
  const query = new URLSearchParams()
  if (params.mine) {
    query.set('mine', 'true')
  }
  if (params.model?.trim()) {
    query.set('model', params.model.trim())
  }
  if (params.keyword?.trim()) {
    query.set('keyword', params.keyword.trim())
  }
  if (params.page && params.page > 1) {
    query.set('p', String(params.page))
  }
  if (params.pageSize) {
    query.set('page_size', String(params.pageSize))
  }
  const suffix = query.toString() ? `?${query.toString()}` : ''
  const res = await api.get<ServerResponse<StudioPlazaResponse>>(
    `/api/studio/plaza${suffix}`
  )
  return requireServerSuccess(res.data).data
}

export async function unshareStudioPlazaVideo(id: number): Promise<void> {
  const res = await api.post<ServerResponse<unknown>>(
    `/api/studio/plaza/${id}/unshare`
  )
  requireServerSuccess(res.data)
}

function unwrapErrorText(raw: string): string {
  const trimmed = raw.trim()
  if (trimmed.startsWith('{') && trimmed.endsWith('}')) {
    try {
      const inner = JSON.parse(trimmed) as unknown
      const extracted = readErrorMessage(inner, '')
      if (extracted) return extracted
    } catch {
      // Keep original text when not valid JSON
    }
  }
  return trimmed
}

function readErrorMessage(payload: unknown, fallback: string): string {
  if (payload && typeof payload === 'object') {
    const obj = payload as Record<string, unknown>
    const err = obj.error
    if (err && typeof err === 'object') {
      const msg = (err as Record<string, unknown>).message
      if (typeof msg === 'string' && msg.trim()) {
        return unwrapErrorText(msg)
      }
    }
    if (typeof obj.message === 'string' && obj.message.trim()) {
      return unwrapErrorText(obj.message)
    }
  }
  return fallback
}

function normalizeBearerKey(apiKey: string): string {
  const trimmed = apiKey.trim()
  return trimmed.startsWith('sk-') ? trimmed : `sk-${trimmed}`
}

export async function submitStudioVideoGeneration(params: {
  apiKey: string
  model: string
  mode?: string
  prompt: string
  duration?: number
  aspectRatio?: string
  resolution?: string
  references: StudioReferenceAsset[]
}): Promise<{ taskId: string; status: string; progress?: string }> {
  const authHeader = `Bearer ${normalizeBearerKey(params.apiKey)}`
  const lowerModel = params.model.trim().toLowerCase()
  const firstFrameRef = params.references.find(
    (ref) => ref.slot === 'first_frame'
  )
  const lastFrameRef = params.references.find(
    (ref) => ref.slot === 'last_frame'
  )
  const imageRefs = params.references.filter((ref) => ref.slot === 'image')
  const orderedImageAssets = [
    ...(firstFrameRef ? [firstFrameRef] : []),
    ...imageRefs,
    ...(lastFrameRef ? [lastFrameRef] : []),
  ]
  const orderedImageRefs = orderedImageAssets
    .map((ref) => ref.dataUrl || ref.remoteUrl || '')
    .filter(Boolean)
  const videoRef = params.references.find((ref) => ref.slot === 'video')
  const audioRef = params.references.find((ref) => ref.slot === 'audio')

  let response: Response
  const singleFile =
    lowerModel.startsWith('sora') &&
    orderedImageAssets.length === 1 &&
    orderedImageAssets[0].file
      ? orderedImageAssets[0]
      : null

  if (singleFile?.file) {
    const formData = new FormData()
    formData.append('model', params.model)
    formData.append('prompt', params.prompt)
    if (params.duration && params.duration > 0) {
      formData.append('seconds', String(params.duration))
    }
    formData.append('input_reference', singleFile.file, singleFile.name)
    response = await fetch('/v1/videos', {
      method: 'POST',
      headers: {
        Accept: 'application/json',
        Authorization: authHeader,
      },
      body: formData,
    })
  } else {
    const body: Record<string, unknown> = {
      model: params.model,
      prompt: params.prompt,
    }
    if (params.duration && params.duration > 0) {
      body.duration = params.duration
      body.seconds = params.duration
    }
    if (params.aspectRatio) {
      body.aspect_ratio = params.aspectRatio
    }
    if (params.resolution) {
      body.resolution = params.resolution
    }

    if (lowerModel.includes('seedance')) {
      const content: Record<string, unknown>[] = []
      if (firstFrameRef && (firstFrameRef.dataUrl || firstFrameRef.remoteUrl)) {
        content.push({
          type: 'image_url',
          role: 'first_frame',
          image_url: { url: firstFrameRef.dataUrl || firstFrameRef.remoteUrl },
        })
      }
      if (lastFrameRef && (lastFrameRef.dataUrl || lastFrameRef.remoteUrl)) {
        content.push({
          type: 'image_url',
          role: 'last_frame',
          image_url: { url: lastFrameRef.dataUrl || lastFrameRef.remoteUrl },
        })
      }
      for (const img of imageRefs) {
        const url = img.dataUrl || img.remoteUrl
        if (url) {
          content.push({
            type: 'image_url',
            role: 'reference_image',
            image_url: { url },
          })
        }
      }
      if (videoRef && (videoRef.dataUrl || videoRef.remoteUrl)) {
        content.push({
          type: 'video_url',
          role: 'reference_video',
          video_url: { url: videoRef.dataUrl || videoRef.remoteUrl },
        })
      }
      if (audioRef && (audioRef.dataUrl || audioRef.remoteUrl)) {
        content.push({
          type: 'audio_url',
          role: 'reference_audio',
          audio_url: { url: audioRef.dataUrl || audioRef.remoteUrl },
        })
      }
      if (content.length > 0) {
        body.metadata = { content }
      }
    } else if (lowerModel.startsWith('kling')) {
      const firstUrl =
        firstFrameRef?.dataUrl ||
        firstFrameRef?.remoteUrl ||
        orderedImageRefs[0]
      if (firstUrl) {
        body.image = firstUrl
      }
      const lastUrl = lastFrameRef?.dataUrl || lastFrameRef?.remoteUrl
      if (lastUrl) {
        body.metadata = { image_tail: lastUrl }
      }
    } else {
      if (orderedImageRefs.length === 1) {
        body.image = orderedImageRefs[0]
      } else if (orderedImageRefs.length > 1) {
        body.images = orderedImageRefs
      }
      if (
        lowerModel === 'grok-imagine-video' &&
        videoRef &&
        (videoRef.dataUrl || videoRef.remoteUrl)
      ) {
        body.video = { url: videoRef.dataUrl || videoRef.remoteUrl }
      }
    }

    response = await fetch('/v1/videos', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
        Authorization: authHeader,
      },
      body: JSON.stringify(body),
    })
  }

  const rawText = await response.text()
  let parsed: Record<string, unknown> = {}
  try {
    parsed = rawText ? (JSON.parse(rawText) as Record<string, unknown>) : {}
  } catch {
    parsed = {}
  }

  if (!response.ok) {
    throw new Error(
      readErrorMessage(parsed, `Video request failed (${response.status})`)
    )
  }

  const taskId = String(parsed.id || parsed.task_id || '').trim()
  if (!taskId) {
    throw new Error('Upstream returned an empty task ID')
  }
  const status = String(parsed.status || 'queued').toLowerCase()
  const progress =
    parsed.progress !== undefined && parsed.progress !== null
      ? `${String(parsed.progress).replace('%', '')}%`
      : undefined
  return { taskId, status, progress }
}

export async function submitStudioImageGeneration(params: {
  apiKey: string
  model: string
  prompt: string
  size?: string
  quality?: string
  count?: number
  references: StudioReferenceAsset[]
}): Promise<StudioMediaAsset[]> {
  const authHeader = `Bearer ${normalizeBearerKey(params.apiKey)}`
  const imageFiles = params.references.filter(
    (ref) => ref.slot === 'image' && Boolean(ref.file)
  )

  let response: Response
  if (imageFiles.length > 0) {
    const formData = new FormData()
    formData.append('model', params.model)
    formData.append('prompt', params.prompt)
    if (params.size) formData.append('size', params.size)
    if (params.count && params.count > 0) {
      formData.append('n', String(params.count))
    }
    if (params.quality && params.quality !== 'auto') {
      formData.append('quality', params.quality)
    }
    for (const ref of imageFiles) {
      if (ref.file) {
        formData.append(
          imageFiles.length > 1 ? 'image[]' : 'image',
          ref.file,
          ref.name
        )
      }
    }
    response = await fetch('/v1/images/edits', {
      method: 'POST',
      headers: {
        Authorization: authHeader,
        Accept: 'application/json',
      },
      body: formData,
    })
  } else {
    const body: Record<string, unknown> = {
      model: params.model,
      prompt: params.prompt,
      n: params.count || 1,
    }
    if (params.size) body.size = params.size
    if (params.quality && params.quality !== 'auto') {
      body.quality = params.quality
    }
    response = await fetch('/v1/images/generations', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
        Authorization: authHeader,
      },
      body: JSON.stringify(body),
    })
  }

  const rawText = await response.text()
  let parsed: Record<string, unknown> = {}
  try {
    parsed = rawText ? (JSON.parse(rawText) as Record<string, unknown>) : {}
  } catch {
    parsed = {}
  }

  if (!response.ok) {
    throw new Error(
      readErrorMessage(parsed, `Image request failed (${response.status})`)
    )
  }

  const list = Array.isArray(parsed.data) ? parsed.data : []
  const assets: StudioMediaAsset[] = []
  for (const entry of list) {
    if (!entry || typeof entry !== 'object') continue
    const item = entry as Record<string, unknown>
    const b64 = typeof item.b64_json === 'string' ? item.b64_json : undefined
    const url = typeof item.url === 'string' ? item.url : undefined
    const revisedPrompt =
      typeof item.revised_prompt === 'string' ? item.revised_prompt : undefined
    if (!b64 && !url) continue
    assets.push({
      kind: 'image',
      b64_json: b64,
      url,
      revised_prompt: revisedPrompt,
    })
  }

  if (assets.length === 0) {
    throw new Error('Upstream returned no image output')
  }
  return assets
}
