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
import type { BillingUsageSchema } from '@/features/pricing/types'

export type StudioKind = 'video' | 'image'

export type StudioVideoMode =
  | 'omni_reference'
  | 'first_last_frame'
  | 'text_to_video'

export type StudioImageMode = 'text_to_image' | 'image_to_image'

export type StudioGenerationMode = StudioVideoMode | StudioImageMode

export type StudioItemStatus = 'queued' | 'in_progress' | 'succeeded' | 'failed'

export type StudioMediaAsset = {
  kind: StudioKind
  mime_type?: string
  url?: string
  b64_json?: string
  file_name?: string
  width?: number
  height?: number
  duration?: number
  revised_prompt?: string
}

export type StudioGroup = {
  id: number
  user_id: number
  name: string
  description: string
  sort_order: number
  created_at: number
  updated_at: number
  item_count: number
}

export type StudioGroupsResponse = {
  groups: StudioGroup[]
  default_count: number
  total_count: number
}

export type StudioItem = {
  id: number
  group_id: number
  kind: StudioKind
  mode: string
  model: string
  vendor: string
  token_id: number
  token_name: string
  prompt: string
  params: Record<string, unknown>
  task_id?: string
  status: StudioItemStatus
  progress?: string
  fail_reason?: string
  media: StudioMediaAsset[]
  favorite: boolean
  shared_to_plaza?: boolean
  shared_at?: number
  created_at: number
  updated_at: number
  expires_at?: number
}

export type StudioPlazaItem = {
  id: number
  mode: string
  model: string
  vendor: string
  prompt: string
  params: Record<string, unknown>
  video_url: string
  author_name: string
  is_owner: boolean
  can_unshare: boolean
  shared_at: number
  created_at: number
  expires_at: number
}

export type StudioPlazaResponse = {
  items: StudioPlazaItem[]
  total: number
  models: string[]
  retention_days?: number
}

export type StudioItemsResponse = {
  items: StudioItem[]
  total: number
  favorite_total: number
  retention_days?: number
}

export type StudioCatalogModel = {
  model_name: string
  kind: StudioKind | ''
  series: string
  vendor_name?: string
  vendor_icon?: string
  icon?: string
  description?: string
  enable_groups: string[]
  modes: string[]
  durations?: number[]
  aspect_ratios?: string[]
  resolutions?: string[]
  sizes?: string[]
  qualities?: string[]
  max_count?: number
  supports_reference_image?: boolean
  supports_reference_video?: boolean
  supports_reference_audio?: boolean
  max_reference_images?: number
  usage_schema?: BillingUsageSchema
}

export type StudioCatalogResponse = {
  video_models: StudioCatalogModel[]
  image_models: StudioCatalogModel[]
  token_models?: StudioCatalogModel[]
  retention_days?: number
}

export type StudioReferenceSlot =
  | 'image'
  | 'video'
  | 'audio'
  | 'first_frame'
  | 'last_frame'

export type StudioReferenceAsset = {
  id: string
  slot: StudioReferenceSlot
  name: string
  mimeType: string
  previewUrl: string
  dataUrl?: string
  file?: File
  remoteUrl?: string
}

export type StudioComposerState = {
  kind: StudioKind
  videoMode: StudioVideoMode
  imageMode: StudioImageMode
  model: string
  prompt: string
  duration: number
  aspectRatio: string
  resolution: string
  imageSize: string
  imageQuality: string
  imageCount: number
  shareToPlaza: boolean
  references: StudioReferenceAsset[]
}

export type StudioGroupFilter = 'all' | number

export type StudioGridDensity = 'comfortable' | 'compact'
