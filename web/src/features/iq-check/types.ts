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
export type IQCheckResultStatus = 'succeeded' | 'failed'

export type IQCheckReasoningEffort =
  | ''
  | 'none'
  | 'minimal'
  | 'low'
  | 'medium'
  | 'high'
  | 'xhigh'
  | 'max'

export type IQCheckTarget = {
  group: string
  model?: string
  reasoning_effort?: IQCheckReasoningEffort
}

export type IQCheckConfig = {
  enabled: boolean
  interval_minutes: number
  prompt: string
  targets: IQCheckTarget[]
  updated_at: number
}

export type IQCheckActiveTask = {
  task_id: string
  status: 'pending' | 'running' | 'succeeded' | 'failed'
  processed: number
  total: number
  progress: number
  created_at: number
  updated_at: number
}

export type IQCheckResultItem = {
  id: number
  run_id: string
  group_name: string
  group_description?: string
  model: string
  reasoning_effort?: IQCheckReasoningEffort
  prompt: string
  status: IQCheckResultStatus
  html_content: string
  error_message?: string
  duration_ms: number
  created_at: number
  expires_at: number
}

export type IQCheckGroupSummary = {
  group: string
  description?: string
}

export type IQCheckSummary = {
  enabled: boolean
  interval_minutes: number
  target_count: number
  prompt: string
  last_run_at: number
  active_task: IQCheckActiveTask | null
}

export type IQCheckResultsResponse = {
  items: IQCheckResultItem[]
  total: number
  page: number
  page_size: number
  window_hours: number
  retention_days: number
  groups: IQCheckGroupSummary[]
  summary: IQCheckSummary
}

export type IQCheckGroupOption = {
  group: string
  description?: string
  channel_count: number
  default_model: string
  models: string[]
}

export type IQCheckConfigResponse = {
  config: IQCheckConfig
  active_task: IQCheckActiveTask | null
  available_groups: IQCheckGroupOption[]
  retention_days: number
}

export type IQCheckRunResponse = {
  task_id: string
  status: string
}
