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
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, test, vi } from 'vitest'

import { STUDIO_GALLERY_IMAGE_DND_MIME } from '../constants'
import { Studio } from '../index'
import type {
  StudioCatalogResponse,
  StudioGroup,
  StudioGroupsResponse,
  StudioItem,
  StudioItemsResponse,
} from '../types'

const studioApiMocks = vi.hoisted(() => ({
  getStudioCatalog:
    vi.fn<(tokenId?: number | null) => Promise<StudioCatalogResponse>>(),
  getStudioGroups: vi.fn<() => Promise<StudioGroupsResponse>>(),
  createStudioGroup:
    vi.fn<
      (data: { name: string; description?: string }) => Promise<StudioGroup>
    >(),
  updateStudioGroup: vi.fn(),
  deleteStudioGroup: vi.fn(),
  getStudioItems: vi.fn<() => Promise<StudioItemsResponse>>(),
  createStudioItem: vi.fn(),
  updateStudioItem: vi.fn(),
  syncStudioItem: vi.fn(),
  deleteStudioItem: vi.fn(),
  submitStudioVideoGeneration: vi.fn(),
  submitStudioImageGeneration: vi.fn(),
}))

const keysApiMocks = vi.hoisted(() => ({
  getApiKeys: vi.fn(),
  fetchTokenKey: vi.fn(),
}))

vi.mock('@tanstack/react-router', () => ({
  Link: (props: { children?: React.ReactNode; to: string }) => (
    <a href={props.to}>{props.children}</a>
  ),
}))

vi.mock('../api', () => studioApiMocks)
vi.mock('@/features/keys/api', () => keysApiMocks)

const sampleCatalog: StudioCatalogResponse = {
  video_models: [
    {
      model_name: 'muse-video',
      kind: 'video',
      series: 'Muse',
      vendor_name: 'Muse',
      enable_groups: ['default'],
      modes: ['omni_reference', 'text_to_video'],
      durations: [4, 5, 8],
      aspect_ratios: ['16:9', '9:16'],
      resolutions: ['480p', '720p', '1080p'],
      supports_reference_image: true,
      supports_reference_video: false,
      supports_reference_audio: false,
      max_reference_images: 1,
    },
  ],
  image_models: [
    {
      model_name: 'gpt-image-1',
      kind: 'image',
      series: 'GPT Image',
      vendor_name: 'OpenAI',
      enable_groups: ['default'],
      modes: ['text_to_image', 'image_to_image'],
      sizes: ['1024x1024', '1536x1024'],
      qualities: ['auto', 'standard', 'hd'],
      max_count: 4,
    },
  ],
}

const sampleApiKey = {
  id: 11,
  name: 'Studio Default Key',
  key: 'sk-masked',
  status: 1,
  remain_quota: 500000,
  used_quota: 0,
  unlimited_quota: false,
  expired_time: -1,
  created_time: 1700000000,
  accessed_time: 1700000000,
  group: 'default',
  auto_groups: null,
  cross_group_retry: false,
  model_limits_enabled: false,
  model_limits: '',
  allow_ips: '',
  allow_user_quota_query: false,
}

function renderStudio() {
  const queryClient = new QueryClient({
    defaultOptions: {
      queries: { retry: false },
    },
  })
  return render(
    <QueryClientProvider client={queryClient}>
      <Studio />
    </QueryClientProvider>
  )
}

describe('Studio', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    studioApiMocks.getStudioCatalog.mockResolvedValue(sampleCatalog)
    studioApiMocks.getStudioGroups.mockResolvedValue({
      groups: [],
      default_count: 0,
      total_count: 0,
    })
    studioApiMocks.getStudioItems.mockResolvedValue({
      items: [],
      total: 0,
      favorite_total: 0,
    })
    keysApiMocks.getApiKeys.mockResolvedValue({
      success: true,
      data: {
        items: [sampleApiKey],
        total: 1,
        page: 1,
        page_size: 100,
      },
    })
    keysApiMocks.fetchTokenKey.mockResolvedValue({
      success: true,
      data: { key: 'real-secret-token' },
    })
  })

  test('renders empty studio workspace, applies inspiration, and switches between video and image modes', async () => {
    const user = userEvent.setup()
    renderStudio()

    expect(
      await screen.findByText('No video creations yet')
    ).toBeInTheDocument()
    expect(
      screen.getByText('Kept for 7 days · Auto-delete')
    ).toBeInTheDocument()
    expect(
      screen.getByText(
        'All generated images and videos are stored for 7 days and automatically deleted upon expiration. Please download important works in time.'
      )
    ).toBeInTheDocument()
    expect(
      screen.getByRole('button', { name: 'Image to video' })
    ).toBeInTheDocument()
    expect(
      screen.queryByRole('button', { name: 'Reference video' })
    ).not.toBeInTheDocument()
    expect(
      screen.queryByRole('button', { name: 'Reference audio' })
    ).not.toBeInTheDocument()

    await user.click(
      screen.getByRole('button', { name: 'Ink Cloud Sea · White Cranes' })
    )
    const promptInput = screen.getByRole('textbox', {
      name: 'Generation prompt',
    })
    expect((promptInput as HTMLTextAreaElement).value).toContain(
      'Chinese ink wash painting'
    )

    const creationGroup = screen.getByRole('group', { name: 'Creation type' })
    const imageSwitch = creationGroup.querySelectorAll('button')[1]
    expect(
      screen.getByRole('button', { name: 'Share to Video Plaza' })
    ).toBeInTheDocument()
    await user.click(imageSwitch)

    expect(
      await screen.findByRole('button', { name: 'Text to image' })
    ).toBeInTheDocument()
    expect(
      screen.queryByRole('button', { name: 'Share to Video Plaza' })
    ).not.toBeInTheDocument()
    expect(
      screen.getByRole('button', { name: 'Image to image' })
    ).toBeInTheDocument()
    expect(
      screen.getByRole('button', { name: 'Generate image' })
    ).toBeInTheDocument()
  })

  test('submits video generation using selected API key and persists the studio record', async () => {
    const user = userEvent.setup()
    studioApiMocks.submitStudioVideoGeneration.mockResolvedValue({
      taskId: 'vid-task-001',
      status: 'queued',
      progress: '0%',
    })
    studioApiMocks.createStudioItem.mockResolvedValue({
      id: 99,
      group_id: 0,
      kind: 'video',
      mode: 'omni_reference',
      model: 'muse-video',
      vendor: 'Muse',
      token_id: 11,
      token_name: 'Studio Default Key',
      prompt: 'White cranes flying across misty peaks',
      params: { duration: '4s', aspect_ratio: '16:9', resolution: '480p' },
      task_id: 'vid-task-001',
      status: 'queued',
      progress: '0%',
      media: [],
      favorite: false,
      created_at: 1700000100,
      updated_at: 1700000100,
    })

    renderStudio()

    await screen.findByText('No video creations yet')
    const promptInput = screen.getByRole('textbox', {
      name: 'Generation prompt',
    })
    await user.type(promptInput, 'White cranes flying across misty peaks')

    const submitButton = screen.getByRole('button', { name: 'Generate video' })
    await waitFor(() => expect(submitButton).toBeEnabled())
    await user.click(submitButton)

    await waitFor(() =>
      expect(studioApiMocks.submitStudioVideoGeneration).toHaveBeenCalledWith(
        expect.objectContaining({
          apiKey: 'real-secret-token',
          model: 'muse-video',
          prompt: 'White cranes flying across misty peaks',
          duration: 4,
          aspectRatio: '16:9',
          resolution: '480p',
        })
      )
    )

    expect(studioApiMocks.createStudioItem).toHaveBeenCalledWith(
      expect.objectContaining({
        group_id: 0,
        kind: 'video',
        model: 'muse-video',
        token_id: 11,
        task_id: 'vid-task-001',
      })
    )
  })

  test('creates a group and toggles favorite on a gallery item', async () => {
    const user = userEvent.setup()
    const sampleItem: StudioItem = {
      id: 7,
      group_id: 0,
      kind: 'image',
      mode: 'text_to_image',
      model: 'gpt-image-1',
      vendor: 'OpenAI',
      token_id: 11,
      token_name: 'Studio Default Key',
      prompt: 'Sunlit glass conservatory',
      params: { size: '1024x1024' },
      status: 'succeeded',
      media: [
        {
          kind: 'image',
          url: '/api/studio/media/1_abcdef0123456789.png',
          mime_type: 'image/png',
        },
      ],
      favorite: false,
      created_at: 1700000200,
      updated_at: 1700000200,
    }
    studioApiMocks.getStudioItems.mockResolvedValue({
      items: [sampleItem],
      total: 1,
      favorite_total: 0,
    })
    studioApiMocks.updateStudioItem.mockResolvedValue({
      ...sampleItem,
      favorite: true,
    })
    studioApiMocks.createStudioGroup.mockResolvedValue({
      id: 3,
      user_id: 1,
      name: 'Campaign Shots',
      description: 'Autumn release',
      sort_order: 0,
      created_at: 1700000300,
      updated_at: 1700000300,
      item_count: 0,
    })

    renderStudio()

    await screen.findByText('Sunlit glass conservatory')
    // Image records must not expose a Video Plaza share action.
    expect(
      screen.queryByRole('button', { name: 'Unshare from Video Plaza' })
    ).not.toBeInTheDocument()
    // Only the video composer's share toggle exists (no share button on the image card).
    expect(
      screen.getAllByRole('button', { name: 'Share to Video Plaza' })
    ).toHaveLength(1)

    await user.click(screen.getByRole('button', { name: 'Favorite' }))
    await waitFor(() =>
      expect(studioApiMocks.updateStudioItem).toHaveBeenCalledWith(7, {
        favorite: true,
      })
    )

    await user.click(screen.getByRole('button', { name: 'New group' }))
    await user.type(screen.getByLabelText('Group name'), 'Campaign Shots')
    await user.type(screen.getByLabelText('Description'), 'Autumn release')
    await user.click(screen.getByRole('button', { name: 'Create' }))

    await waitFor(() =>
      expect(studioApiMocks.createStudioGroup).toHaveBeenCalledWith({
        name: 'Campaign Shots',
        description: 'Autumn release',
      })
    )
  })

  test('allows sharing a completed Studio video to Video Plaza', async () => {
    const user = userEvent.setup()
    const videoItem: StudioItem = {
      id: 42,
      group_id: 0,
      kind: 'video',
      mode: 'text_to_video',
      model: 'muse-video',
      vendor: 'Muse',
      token_id: 11,
      token_name: 'Studio Default Key',
      prompt: 'White cranes flying across misty peaks',
      params: { duration: '4s' },
      task_id: 'task_share_42',
      status: 'succeeded',
      media: [
        {
          kind: 'video',
          url: '/v1/tasks/task_share_42/artifacts/video/content',
          mime_type: 'video/mp4',
        },
      ],
      favorite: false,
      shared_to_plaza: false,
      created_at: 1700000400,
      updated_at: 1700000400,
    }
    studioApiMocks.getStudioItems.mockResolvedValue({
      items: [videoItem],
      total: 1,
      favorite_total: 0,
    })
    studioApiMocks.updateStudioItem.mockResolvedValue({
      ...videoItem,
      shared_to_plaza: true,
    })

    renderStudio()

    await screen.findByText('White cranes flying across misty peaks')
    const shareButtons = screen.getAllByRole('button', {
      name: 'Share to Video Plaza',
    })
    // First is on the video card, second is in the video composer.
    expect(shareButtons).toHaveLength(2)
    await user.click(shareButtons[0])

    await waitFor(() =>
      expect(studioApiMocks.updateStudioItem).toHaveBeenCalledWith(42, {
        shared_to_plaza: true,
      })
    )
  })

  test('supports dragging and dropping image files onto the reference image slot and rejects unsupported file types', async () => {
    const user = userEvent.setup()
    renderStudio()

    await screen.findByText('No video creations yet')
    const creationGroup = screen.getByRole('group', { name: 'Creation type' })
    await user.click(creationGroup.querySelectorAll('button')[1])
    await user.click(
      await screen.findByRole('button', { name: 'Image to image' })
    )

    const refImageSlot = screen.getByRole('button', { name: 'Reference image' })
    expect(refImageSlot).not.toHaveAttribute('data-drag-active')

    fireEvent.dragEnter(refImageSlot, {
      dataTransfer: { types: ['Files'], files: [], dropEffect: 'none' },
    })
    expect(refImageSlot).toHaveAttribute('data-drag-active', 'true')
    expect(screen.getByText('Drop to upload')).toBeInTheDocument()

    // Moving cursor onto an inner child element fires dragenter on child before dragleave on parent
    // (including Safari/jsdom where relatedTarget is null) and must not flicker off drag state.
    const innerLabel = screen.getByText('Drop to upload')
    fireEvent.dragEnter(innerLabel, {
      dataTransfer: { types: ['Files'], files: [], dropEffect: 'none' },
    })
    fireEvent.dragLeave(refImageSlot)
    expect(refImageSlot).toHaveAttribute('data-drag-active', 'true')

    // Leaving outside the slot clears active drag state.
    fireEvent.dragLeave(innerLabel)
    expect(refImageSlot).not.toHaveAttribute('data-drag-active')

    // Unsupported file type on drop is rejected without adding a broken asset.
    const badFile = new File(['hello'], 'notes.txt', { type: 'text/plain' })
    fireEvent.drop(refImageSlot, {
      dataTransfer: { types: ['Files'], files: [badFile] },
    })
    expect(screen.queryByText('notes.txt')).not.toBeInTheDocument()

    // Dropping multiple valid images attaches all of them.
    const pngFile = new File(['png-bytes'], 'scene-1.png', {
      type: 'image/png',
    })
    const webpFile = new File(['webp-bytes'], 'scene-2.webp', {
      type: 'image/webp',
    })
    fireEvent.dragOver(refImageSlot, {
      dataTransfer: {
        types: ['Files'],
        files: [pngFile, webpFile],
        dropEffect: 'none',
      },
    })
    expect(refImageSlot).toHaveAttribute('data-drag-active', 'true')

    fireEvent.drop(refImageSlot, {
      dataTransfer: { types: ['Files'], files: [pngFile, webpFile] },
    })
    expect(refImageSlot).not.toHaveAttribute('data-drag-active')

    expect(await screen.findByText('scene-1.png')).toBeInTheDocument()
    expect(screen.getByText('scene-2.webp')).toBeInTheDocument()
    expect(
      screen.getByRole('button', { name: 'Remove scene-1.png' })
    ).toBeInTheDocument()
  })

  test('supports dragging a generated gallery image onto the reference image slot', async () => {
    const sampleItem: StudioItem = {
      id: 88,
      group_id: 0,
      kind: 'image',
      mode: 'text_to_image',
      model: 'gpt-image-1',
      vendor: 'OpenAI',
      token_id: 11,
      token_name: 'Studio Default Key',
      prompt: 'Porcelain vase on travertine',
      params: { size: '1024x1024' },
      status: 'succeeded',
      media: [
        {
          kind: 'image',
          url: '/api/studio/media/88_sample.png',
          mime_type: 'image/png',
        },
      ],
      favorite: false,
      created_at: 1700000500,
      updated_at: 1700000500,
    }
    studioApiMocks.getStudioItems.mockResolvedValue({
      items: [sampleItem],
      total: 1,
      favorite_total: 0,
    })

    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockRejectedValueOnce(new Error('offline fallback'))

    renderStudio()

    await screen.findByText('Porcelain vase on travertine')
    const galleryPreviewBtn = screen.getByRole('button', {
      name: 'Preview gpt-image-1',
    })
    expect(galleryPreviewBtn).toHaveAttribute('draggable', 'true')

    const store = new Map<string, string>()
    const dataTransfer = {
      effectAllowed: 'all',
      dropEffect: 'none',
      files: [] as unknown as FileList,
      get types() {
        return [...store.keys()]
      },
      setData: (type: string, val: string) => {
        store.set(type, val)
      },
      getData: (type: string) => store.get(type) ?? '',
    }

    fireEvent.dragStart(galleryPreviewBtn, { dataTransfer })
    expect(dataTransfer.getData(STUDIO_GALLERY_IMAGE_DND_MIME)).toBe('88')

    // Video composer's Reference image slot is already visible by default in omni_reference mode.
    const refImageSlot = screen.getByRole('button', { name: 'Reference image' })
    fireEvent.dragOver(refImageSlot, { dataTransfer })
    expect(refImageSlot).toHaveAttribute('data-drag-active', 'true')

    fireEvent.drop(refImageSlot, { dataTransfer })
    expect(await screen.findByText('gpt-image-1-88.png')).toBeInTheDocument()
    fetchSpy.mockRestore()
  })

  test('omits the model series selector and lists all models inside the selected API key directly', async () => {
    const user = userEvent.setup()
    studioApiMocks.getStudioCatalog.mockResolvedValue({
      video_models: [],
      image_models: [],
      token_models: [
        {
          model_name: 'gpt-image-2.5-flare',
          kind: 'image',
          series: 'OpenAI',
          vendor_name: 'OpenAI',
          enable_groups: ['default'],
          modes: ['text_to_image', 'image_to_image'],
          sizes: ['1024x1024'],
          qualities: ['auto'],
          max_count: 4,
        },
        {
          model_name: 'Nano-banana-Pro',
          kind: '',
          series: 'Other',
          enable_groups: ['default'],
          modes: ['text_to_image', 'image_to_image'],
          sizes: ['1024x1024'],
          qualities: ['auto'],
          max_count: 4,
        },
        {
          model_name: '无限制-NovelAI-V5',
          kind: '',
          series: 'Other',
          enable_groups: ['default'],
          modes: ['text_to_image', 'image_to_image'],
          sizes: ['1024x1024'],
          qualities: ['auto'],
          max_count: 4,
        },
      ],
    })

    renderStudio()

    await waitFor(() =>
      expect(studioApiMocks.getStudioCatalog).toHaveBeenCalledWith(11)
    )
    expect(screen.queryByLabelText('Model series')).not.toBeInTheDocument()

    const modelTrigger = screen.getByRole('combobox', { name: 'Model' })
    await waitFor(() => expect(modelTrigger).toBeEnabled())
    await user.click(modelTrigger)

    expect(
      await screen.findByRole('option', { name: 'gpt-image-2.5-flare' })
    ).toBeVisible()
    expect(
      screen.getByRole('option', { name: 'Nano-banana-Pro' })
    ).toBeVisible()
    expect(
      screen.getByRole('option', { name: '无限制-NovelAI-V5' })
    ).toBeVisible()
  })
})
