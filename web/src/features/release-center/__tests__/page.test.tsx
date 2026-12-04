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
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { api } from '@/lib/api'

import { ReleaseCenter } from '../index'

let client: QueryClient

beforeEach(() => {
  client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  })
  vi.spyOn(api, 'get').mockImplementation(async (url) => {
    if (url === '/api/release-center/status') {
      return {
        data: {
          success: true,
          data: {
            app_version: 'v1.0.0',
            node_name: 'new-api-blue',
            config: {
              repo_url: 'https://github.com/example/new-api.git',
              branch: 'main',
              auth_mode: 'https_pat',
              username: 'x-access-token',
              has_token: true,
            },
            agent: {
              configured: true,
              online: true,
              version: 'v1.0.0',
              workspace: '/opt/new-api',
              docker_connected: true,
              docker_version: '27.5.1',
              active_slot: 'blue',
              maintenance_mode: false,
              slots: [
                {
                  slot: 'blue',
                  service: 'new-api-blue',
                  running: true,
                  health: 'healthy',
                  image: 'new-api:20261204',
                },
                {
                  slot: 'green',
                  service: 'new-api-green',
                  running: false,
                  health: 'stopped',
                  image: 'new-api:20261203',
                },
              ],
              git: {
                available: true,
                origin_url: 'https://github.com/example/new-api.git',
                branch: 'main',
                commit_sha: 'a792d4c35e',
                commit_subject: 'feat: blue-green release center',
                dirty: false,
              },
              backups: [],
              active_job: null,
              recent_jobs: [],
            },
          },
        },
      }
    }
    throw new Error(`Unexpected GET ${url}`)
  })
})

afterEach(() => {
  cleanup()
  client.clear()
  vi.restoreAllMocks()
})

describe('ReleaseCenter', () => {
  it('renders agent status, slot, git config, and runs preflight risk scan', async () => {
    const user = userEvent.setup()
    vi.spyOn(api, 'post').mockImplementation(async (url) => {
      if (url === '/api/release-center/preflight') {
        return {
          data: {
            success: true,
            data: {
              mode: 'fetch',
              current_commit: 'a792d4c35e',
              target_commit: 'b901e2f41a',
              target_branch: 'main',
              up_to_date: false,
              commits_ahead: [
                {
                  sha: 'b901e2f41a',
                  subject: 'feat: drop legacy column',
                  author: 'dev',
                  date: '2026-12-04T12:00:00Z',
                },
              ],
              changed_files: ['model/user.go', 'web/src/App.tsx'],
              backend_changed: true,
              frontend_changed: true,
              migration_files: ['model/user.go'],
              risk_level: 'destructive',
              risks: [
                {
                  file: 'model/user.go',
                  severity: 'destructive',
                  rule: 'GORM DropColumn / DropTable',
                  snippet: 'db.Migrator().DropColumn(&User{}, "old")',
                },
              ],
              recommended_mode: 'maintenance_window',
            },
          },
        }
      }
      if (url === '/api/release-center/config/reveal-token') {
        return { data: { success: true, data: { token: 'ghp_revealed' } } }
      }
      throw new Error(`Unexpected POST ${url}`)
    })

    render(
      <QueryClientProvider client={client}>
        <ReleaseCenter />
      </QueryClientProvider>
    )

    expect(await screen.findByText('Online v1.0.0')).toBeVisible()
    expect(screen.getByText('BLUE')).toBeVisible()
    expect(screen.getByText('a792d4c35e')).toBeVisible()
    expect(screen.getByText('Token encrypted & saved')).toBeVisible()

    await user.click(screen.getByRole('button', { name: 'Show token' }))
    await waitFor(() =>
      expect(screen.getByLabelText('Personal Access Token (PAT)')).toHaveValue(
        'ghp_revealed'
      )
    )

    await user.click(screen.getByRole('button', { name: 'Fetch & preflight' }))
    expect(await screen.findByText('Destructive DDL detected')).toBeVisible()
    expect(
      screen.getByText('Recommended: Backup + Maintenance window')
    ).toBeVisible()
    expect(screen.getByText('GORM DropColumn / DropTable')).toBeVisible()
  })
})
