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
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, test, vi } from 'vitest'

import type { StudioPlazaResponse } from '@/features/studio/types'

import { VideoPlaza } from '../index'

const plazaApiMocks = vi.hoisted(() => ({
  getStudioPlazaVideos: vi.fn<() => Promise<StudioPlazaResponse>>(),
  unshareStudioPlazaVideo: vi.fn<(id: number) => Promise<void>>(),
}))

vi.mock('@tanstack/react-router', () => ({
  Link: (props: { children?: React.ReactNode; to: string }) => (
    <a href={props.to}>{props.children}</a>
  ),
}))

vi.mock('@/features/studio/api', () => plazaApiMocks)

function renderVideoPlaza() {
  const queryClient = new QueryClient({
    defaultOptions: {
      queries: { retry: false },
    },
  })
  return render(
    <QueryClientProvider client={queryClient}>
      <VideoPlaza />
    </QueryClientProvider>
  )
}

describe('VideoPlaza', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    plazaApiMocks.unshareStudioPlazaVideo.mockResolvedValue()
  })

  test('renders 7-day retention and Studio-only notice without any file upload control', async () => {
    plazaApiMocks.getStudioPlazaVideos.mockResolvedValue({
      items: [],
      total: 0,
      models: [],
      retention_days: 7,
    })

    const { container } = renderVideoPlaza()

    expect(await screen.findByText('No shared videos yet')).toBeInTheDocument()
    expect(
      screen.getByText(
        'Only videos generated in this site’s Studio can be shared here (uploads and images are not supported). All shared videos are kept for 7 days and automatically deleted upon expiration.'
      )
    ).toBeInTheDocument()
    expect(container.querySelector('input[type="file"]')).toBeNull()
  })

  test('renders shared videos and lets owner unshare from Video Plaza', async () => {
    const user = userEvent.setup()
    const now = Math.floor(Date.now() / 1000)
    plazaApiMocks.getStudioPlazaVideos.mockResolvedValue({
      items: [
        {
          id: 55,
          mode: 'text_to_video',
          model: 'muse-video',
          vendor: 'Muse',
          prompt: 'Lanterns drifting over a quiet river at night',
          params: { duration: '5s' },
          video_url: '/api/studio/plaza/55/content',
          author_name: 'Alice Creator',
          is_owner: true,
          can_unshare: true,
          shared_at: now - 3600,
          created_at: now - 3600,
          expires_at: now + 6 * 86400,
        },
      ],
      total: 1,
      models: ['muse-video'],
      retention_days: 7,
    })

    renderVideoPlaza()

    expect(
      await screen.findByText('Lanterns drifting over a quiet river at night')
    ).toBeInTheDocument()
    expect(screen.getByText('Alice Creator')).toBeInTheDocument()
    expect(
      screen.getByRole('link', { name: 'Try in Studio' })
    ).toBeInTheDocument()

    await user.click(
      screen.getByRole('button', { name: 'Unshare from Video Plaza' })
    )
    await user.click(screen.getByRole('button', { name: 'Unshare' }))

    await waitFor(() =>
      expect(plazaApiMocks.unshareStudioPlazaVideo).toHaveBeenCalledWith(55)
    )
  })
})
