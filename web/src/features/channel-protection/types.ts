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
export type ChannelCircuitScopeType = 'channel' | 'key' | 'model' | 'key_model'

export type ChannelCircuitPhase =
  | 'open'
  | 'probe_ready'
  | 'probing'
  | 'half_open'
  | 'warmup'
  | 'closed'

export type ChannelCircuitHealthState =
  | 'open'
  | 'partial_open'
  | 'probe_ready'
  | 'recovering'
  | 'healthy'
  | 'unprotected'
  | 'disabled'

export interface ChannelCircuitScopeStatus {
  scope: ChannelCircuitScopeType
  phase: ChannelCircuitPhase
  models?: string[]
  model_hash?: string
  key_indices?: number[]
  key_hash?: string
  level: number
  streak: number
  successes: number
  until_ms: number
  remaining_ms: number
  warmup_percent?: number
  window_total: number
  window_failed: number
  updated_ms: number
}

export interface ChannelCircuitChannelStatus {
  id: number
  name: string
  type: number
  status: number
  auto_ban: boolean
  protection_active: boolean
  priority: number
  weight: number
  groups: string[]
  tag?: string
  multi_key: boolean
  multi_key_size: number
  model_count: number
  health_state: ChannelCircuitHealthState
  open_scope_count: number
  probe_ready_count: number
  recovering_count: number
  window_total: number
  window_failed: number
  max_streak: number
  max_level: number
  next_retry_at_ms: number
  next_retry_in_ms: number
  active_scopes: ChannelCircuitScopeStatus[]
}

export interface ChannelCircuitGroupSummary {
  group: string
  group_ratio?: number | null
  total_count: number
  protected_count: number
  healthy_count: number
  open_count: number
  partial_count: number
  probe_ready_count: number
  recovering_count: number
  unprotected_count: number
  disabled_count: number
  channels: ChannelCircuitChannelStatus[]
}

export interface ChannelCircuitOverview {
  global_enabled: boolean
  storage_backend: 'redis' | 'memory' | string
  generated_at_ms: number
  failure_window_seconds: number
  failure_threshold: number
  failure_min_samples: number
  failure_rate_percent: number
  base_cooldown_seconds: number
  max_cooldown_seconds: number
  total_groups: number
  total_channels: number
  protected_channels: number
  healthy_channels: number
  impacted_channels: number
  recovering_channels: number
  unprotected_channels: number
  disabled_channels: number
  groups: ChannelCircuitGroupSummary[]
}

export type HealthFilterValue =
  | 'all'
  | 'impacted_or_recovering'
  | 'open'
  | 'healthy'
  | 'unprotected'
  | 'disabled'
