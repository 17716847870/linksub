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

export type GitAuthMode = 'public_or_ssh' | 'https_pat'

export interface ReleaseCenterConfig {
  repo_url: string
  branch: string
  auth_mode: GitAuthMode
  username: string
  has_token: boolean
}

export interface ReleaseCenterConfigUpdate {
  repo_url: string
  branch: string
  auth_mode: GitAuthMode
  username: string
  token?: string
  clear_token?: boolean
}

export interface ReleaseAgentSlotStatus {
  slot: string
  service: string
  running: boolean
  health: string
  image: string
}

export interface ReleaseBackupInfo {
  filename: string
  size_bytes: number
  created_at: number
}

export interface ReleaseJobInfo {
  id: string
  kind: 'deploy' | 'rollback' | string
  status: 'running' | 'succeeded' | 'failed' | string
  mode: 'blue_green' | 'maintenance_window' | string
  dry_run: boolean
  from_slot: string
  target_slot: string
  started_at: number
  finished_at?: number
  error?: string
  backup_file?: string
  logs: string[]
}

export interface GitSummary {
  available: boolean
  origin_url: string
  branch: string
  commit_sha: string
  commit_subject: string
  dirty: boolean
}

export interface ReleaseAgentSummary {
  configured: boolean
  online: boolean
  error?: string
  version?: string
  workspace?: string
  docker_connected: boolean
  docker_version?: string
  active_slot: string
  maintenance_mode: boolean
  slots: ReleaseAgentSlotStatus[]
  git: GitSummary
  backups: ReleaseBackupInfo[]
  active_job?: ReleaseJobInfo | null
  recent_jobs: ReleaseJobInfo[]
}

export interface ReleaseCenterStatus {
  app_version: string
  node_name: string
  config: ReleaseCenterConfig
  agent: ReleaseAgentSummary
}

export interface CommitInfo {
  sha: string
  subject: string
  author: string
  date: string
}

export interface MigrationRisk {
  file: string
  severity: 'warning' | 'destructive' | string
  rule: string
  snippet: string
}

export interface PreflightResult {
  mode: 'local' | 'fetch' | string
  current_commit: string
  target_commit: string
  target_branch: string
  up_to_date: boolean
  commits_ahead: CommitInfo[]
  changed_files: string[]
  backend_changed: boolean
  frontend_changed: boolean
  migration_files: string[]
  risk_level: 'safe' | 'warning' | 'destructive' | string
  risks: MigrationRisk[]
  recommended_mode: 'blue_green' | 'maintenance_window' | string
}

export interface ReleaseDeployRequest {
  dry_run: boolean
  skip_git_pull: boolean
  force_maintenance: boolean
  image?: string
}

export async function getReleaseCenterStatus(): Promise<ReleaseCenterStatus> {
  const response = await api.get('/api/release-center/status')
  return requireServerSuccess(response.data).data
}

export async function saveReleaseCenterConfig(
  payload: ReleaseCenterConfigUpdate
): Promise<ReleaseCenterConfig> {
  const response = await api.put('/api/release-center/config', payload)
  return requireServerSuccess(response.data).data
}

export async function revealReleaseCenterToken(): Promise<string> {
  const response = await api.post('/api/release-center/config/reveal-token')
  return requireServerSuccess(response.data).data?.token ?? ''
}

export async function runReleasePreflight(
  mode: 'local' | 'fetch'
): Promise<PreflightResult> {
  const response = await api.post('/api/release-center/preflight', { mode })
  return requireServerSuccess(response.data).data
}

export async function triggerReleaseBackup(): Promise<ReleaseBackupInfo> {
  const response = await api.post('/api/release-center/backup')
  return requireServerSuccess(response.data).data
}

export async function setReleaseMaintenance(enabled: boolean): Promise<void> {
  const response = await api.post('/api/release-center/maintenance', {
    enabled,
  })
  requireServerSuccess(response.data)
}

export async function startReleaseDeploy(
  payload: ReleaseDeployRequest
): Promise<{ job_id: string; status: string }> {
  const response = await api.post('/api/release-center/deploy', payload)
  return requireServerSuccess(response.data).data
}

export async function startReleaseRollback(): Promise<{
  job_id: string
  status: string
}> {
  const response = await api.post('/api/release-center/rollback')
  return requireServerSuccess(response.data).data
}

export async function getReleaseJob(jobId: string): Promise<ReleaseJobInfo> {
  const response = await api.get(`/api/release-center/jobs/${jobId}`)
  return requireServerSuccess(response.data).data
}
