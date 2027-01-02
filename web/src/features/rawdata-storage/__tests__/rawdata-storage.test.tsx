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
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { RawDataStoragePage } from '../index'
import type { RawDataStatusData } from '../types'

const mockGetRawDataStatus = vi.fn()
const mockUpdateRawDataConfig = vi.fn()
const mockTestRawDataS3Connection = vi.fn()
const mockFlushRawDataBuffers = vi.fn()
const mockRetryRawDataUpload = vi.fn()

vi.mock('../api', () => ({
  getRawDataStatus: () => mockGetRawDataStatus(),
  updateRawDataConfig: (...args: unknown[]) => mockUpdateRawDataConfig(...args),
  testRawDataS3Connection: (...args: unknown[]) =>
    mockTestRawDataS3Connection(...args),
  flushRawDataBuffers: (...args: unknown[]) => mockFlushRawDataBuffers(...args),
  retryRawDataUpload: (...args: unknown[]) => mockRetryRawDataUpload(...args),
}))

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, params?: Record<string, unknown>) => {
      if (!params) return key
      return Object.entries(params).reduce(
        (acc, [k, v]) => acc.replaceAll(`{{${k}}}`, String(v)),
        key
      )
    },
    i18n: { language: 'en', resolvedLanguage: 'en' },
  }),
}))

const sampleStatus: RawDataStatusData = {
  config: {
    enabled: true,
    storage_mode: 'jsonl',
    dir: '/data/upstream_rawdata',
    max_files: 0,
    max_per_model: 0,
    max_per_session: 1,
    max_body_mb: 64,
    include_errors: false,
    include_probes: false,
    include_non_stream: false,
    models: ['gpt-6-astra', 'gpt-6.3-astra'],
    max_file_size_gb: 10,
    max_file_size_bytes: 10 * 1024 * 1024 * 1024,
    timezone: 'Asia/Shanghai',
    delete_local_after_upload: true,
    s3_enabled: true,
    s3_dry_run: true,
    s3_provider: 'Amazon Web Services / Amazon S3',
    s3_bucket: 'incoming-test-bucket',
    s3_region: 'ap-southeast-1',
    s3_endpoint: 'https://s3.ap-southeast-1.amazonaws.com',
    s3_prefix: '',
    s3_access_key_id: 'AKIATEST000000000001',
    has_secret_access_key: true,
    has_session_token: false,
  },
  summary: {
    active_buffers: 1,
    active_bytes: 1048576,
    active_records: 42,
    pending_uploads: 0,
    uploaded_files: 2,
    uploaded_bytes: 21474836480,
    uploaded_records: 1200,
    dry_run_files: 1,
    failed_uploads: 0,
    legacy_json_files: 0,
  },
  active_buffers: [
    {
      date: '2027-01-02',
      model: 'gpt-6-astra',
      filename: 'gpt-6-astra-2027-01-02-091530.jsonl',
      local_path:
        '/data/upstream_rawdata/jsonl/2027-01-02/gpt-6-astra/gpt-6-astra-2027-01-02-091530.jsonl',
      object_key:
        '2027-01-02/gpt-6-astra/gpt-6-astra-2027-01-02-091530.jsonl',
      s3_uri:
        's3://incoming-test-bucket/2027-01-02/gpt-6-astra/gpt-6-astra-2027-01-02-091530.jsonl',
      record_count: 42,
      size_bytes: 1048576,
      max_file_size_bytes: 10 * 1024 * 1024 * 1024,
      created_at: '2027-01-02T09:15:30+08:00',
      last_write_at: '2027-01-02T09:20:00+08:00',
    },
  ],
  upload_history: [
    {
      id: 'shard-1',
      date: '2027-01-02',
      model: 'gpt-6.3-astra',
      filename: 'gpt-6.3-astra-2027-01-02-080000.jsonl',
      local_path:
        '/data/upstream_rawdata/jsonl/2027-01-02/gpt-6.3-astra/gpt-6.3-astra-2027-01-02-080000.jsonl',
      object_key:
        '2027-01-02/gpt-6.3-astra/gpt-6.3-astra-2027-01-02-080000.jsonl',
      s3_uri:
        's3://incoming-test-bucket/2027-01-02/gpt-6.3-astra/gpt-6.3-astra-2027-01-02-080000.jsonl',
      record_count: 500,
      size_bytes: 10737418240,
      status: 'dry_run',
      trigger: 'manual_flush',
      dry_run: true,
      sealed_at: '2027-01-02T08:30:00+08:00',
      local_exists: true,
    },
  ],
  path_previews: [],
}

function renderPage() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  return render(
    <QueryClientProvider client={queryClient}>
      <RawDataStoragePage />
    </QueryClientProvider>
  )
}

describe('RawDataStoragePage', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockGetRawDataStatus.mockResolvedValue({
      success: true,
      message: '',
      data: sampleStatus,
    })
    mockTestRawDataS3Connection.mockResolvedValue({
      success: true,
      message: '',
      data: {
        reachable: true,
        read_only_checked: true,
        status_code: 200,
        latency_ms: 42,
        endpoint: 'https://s3.ap-southeast-1.amazonaws.com',
        bucket: 'incoming-test-bucket',
        region: 'ap-southeast-1',
        sample_s3_uri:
          's3://incoming-test-bucket/2027-01-02/gpt-6-astra/gpt-6-astra-2027-01-02-091530.jsonl',
        message: 'Bucket reachable via read-only HeadBucket (no data uploaded)',
      },
    })
    mockFlushRawDataBuffers.mockResolvedValue({
      success: true,
      message: '',
      data: { sealed_count: 1, dry_run: true, items: [] },
    })
  })

  it('renders JSONL storage structure, active buffers, and dry-run banner', async () => {
    renderPage()

    expect(
      await screen.findByText('JSONL Storage Structure')
    ).toBeInTheDocument()
    expect(screen.getByText('Rawdata JSONL & S3 Storage')).toBeInTheDocument()
    expect(screen.getByText('Dry-Run Mode Is Active')).toBeInTheDocument()
    expect(screen.getByText('Configured')).toBeInTheDocument()
    expect(
      screen.getAllByText('gpt-6-astra-2027-01-02-091530.jsonl').length
    ).toBeGreaterThanOrEqual(2)
  })

  it('invokes read-only S3 connection check without uploading data', async () => {
    const user = userEvent.setup()
    renderPage()

    const testBtn = await screen.findByRole('button', {
      name: 'Test Connection (Read-Only)',
    })
    await user.click(testBtn)

    await waitFor(() => {
      expect(mockTestRawDataS3Connection).toHaveBeenCalledTimes(1)
    })
    expect(
      await screen.findByText('S3 Bucket Reachable (Read-Only Check)')
    ).toBeInTheDocument()
  })

  it('supports dry-run rollover confirmation flow', async () => {
    const user = userEvent.setup()
    renderPage()

    const dryRunBtn = await screen.findByRole('button', {
      name: 'Dry-Run Rollover',
    })
    await user.click(dryRunBtn)

    const confirmBtn = await screen.findByRole('button', {
      name: 'Run Dry-Run',
    })
    await user.click(confirmBtn)

    await waitFor(() => {
      expect(mockFlushRawDataBuffers).toHaveBeenCalledWith(true)
    })
  })
})
