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
import type { TFunction } from 'i18next'

import type { StatusVariant } from '@/components/status-badge'

import type {
  ChannelCircuitChannelStatus,
  ChannelCircuitGroupSummary,
  ChannelCircuitHealthState,
  ChannelCircuitPhase,
  ChannelCircuitScopeStatus,
  HealthFilterValue,
} from '../types'

export interface CircuitFilterOptions {
  query: string
  group: string
  health: HealthFilterValue
  protectedOnly: boolean
}

export function formatRemainingDuration(ms: number, t: TFunction): string {
  const totalSeconds = Math.max(0, Math.ceil(ms / 1000))
  if (totalSeconds < 60) {
    return t('{{seconds}}s', { seconds: totalSeconds })
  }
  const hours = Math.floor(totalSeconds / 3600)
  const minutes = Math.floor((totalSeconds % 3600) / 60)
  const seconds = totalSeconds % 60
  if (hours > 0) {
    if (minutes > 0) {
      return t('{{hours}}h {{minutes}}m', { hours, minutes })
    }
    return t('{{hours}}h', { hours })
  }
  if (seconds > 0) {
    return t('{{minutes}}m {{seconds}}s', { minutes, seconds })
  }
  return t('{{minutes}}m', { minutes })
}

export function getHealthStatusMeta(
  state: ChannelCircuitHealthState,
  t: TFunction
): { label: string; variant: StatusVariant } {
  switch (state) {
    case 'open':
      return { label: t('Cooling Down'), variant: 'danger' }
    case 'partial_open':
      return { label: t('Partially Cooling Down'), variant: 'warning' }
    case 'probe_ready':
      return { label: t('Probe Ready'), variant: 'amber' }
    case 'recovering':
      return { label: t('Recovering'), variant: 'info' }
    case 'healthy':
      return { label: t('Healthy'), variant: 'success' }
    case 'disabled':
      return { label: t('Disabled'), variant: 'neutral' }
    case 'unprotected':
    default:
      return { label: t('Unprotected'), variant: 'neutral' }
  }
}

export function getScopePhaseVariant(
  phase: ChannelCircuitPhase
): StatusVariant {
  switch (phase) {
    case 'open':
      return 'danger'
    case 'probe_ready':
      return 'warning'
    case 'probing':
    case 'half_open':
    case 'warmup':
      return 'info'
    default:
      return 'success'
  }
}

export function formatScopeTarget(
  scope: ChannelCircuitScopeStatus,
  t: TFunction
): string {
  if (scope.scope === 'channel') {
    return t('Entire Channel')
  }
  const keyLabel = formatKeyPart(scope, t)
  const modelLabel = formatModelPart(scope)
  if (scope.scope === 'key') {
    return keyLabel
  }
  if (scope.scope === 'model') {
    return modelLabel
  }
  return `${keyLabel} · ${modelLabel}`
}

function formatKeyPart(scope: ChannelCircuitScopeStatus, t: TFunction): string {
  if (scope.key_indices && scope.key_indices.length > 0) {
    return t('Key #{{index}}', { index: scope.key_indices.join(', #') })
  }
  const shortHash = scope.key_hash ? scope.key_hash.slice(0, 6) : ''
  return shortHash ? t('Key {{hash}}', { hash: shortHash }) : t('Key')
}

function formatModelPart(scope: ChannelCircuitScopeStatus): string {
  if (scope.models && scope.models.length > 0) {
    if (scope.models.length <= 2) {
      return scope.models.join(', ')
    }
    return `${scope.models.slice(0, 2).join(', ')} +${scope.models.length - 2}`
  }
  return scope.model_hash ? `#${scope.model_hash.slice(0, 8)}` : '-'
}

export function formatScopePhaseDetail(
  scope: ChannelCircuitScopeStatus,
  t: TFunction
): string {
  const levelSuffix = scope.level > 0 ? ` · L${scope.level}` : ''
  switch (scope.phase) {
    case 'open': {
      const remaining = formatRemainingDuration(scope.remaining_ms, t)
      return `${t('Cooldown {{time}}', { time: remaining })}${levelSuffix}`
    }
    case 'probe_ready':
      return `${t('Probe Ready')}${levelSuffix}`
    case 'probing':
      return `${t('Probing')}${levelSuffix}`
    case 'half_open':
      return `${t('Half-Open ({{count}}/2)', { count: scope.successes })}${levelSuffix}`
    case 'warmup': {
      const percent = scope.warmup_percent ?? 10
      const remaining = formatRemainingDuration(scope.remaining_ms, t)
      return t('Warmup {{percent}}% ({{time}})', { percent, time: remaining })
    }
    default:
      return t('Healthy')
  }
}

function matchesHealthFilter(
  channel: ChannelCircuitChannelStatus,
  health: HealthFilterValue
): boolean {
  switch (health) {
    case 'all':
      return true
    case 'impacted_or_recovering':
      return (
        channel.health_state === 'open' ||
        channel.health_state === 'partial_open' ||
        channel.health_state === 'probe_ready' ||
        channel.health_state === 'recovering'
      )
    case 'open':
      return (
        channel.health_state === 'open' ||
        channel.health_state === 'partial_open'
      )
    case 'healthy':
      return channel.health_state === 'healthy'
    case 'unprotected':
      return channel.health_state === 'unprotected'
    case 'disabled':
      return channel.health_state === 'disabled'
  }
}

function matchesSearchQuery(
  groupName: string,
  channel: ChannelCircuitChannelStatus,
  normalizedQuery: string
): boolean {
  if (!normalizedQuery) return true
  if (groupName.toLowerCase().includes(normalizedQuery)) return true
  if (String(channel.id).includes(normalizedQuery)) return true
  if (channel.name.toLowerCase().includes(normalizedQuery)) return true
  if (channel.tag && channel.tag.toLowerCase().includes(normalizedQuery)) {
    return true
  }
  return channel.active_scopes.some((scope) =>
    (scope.models ?? []).some((model) =>
      model.toLowerCase().includes(normalizedQuery)
    )
  )
}

export function filterCircuitGroups(
  groups: ChannelCircuitGroupSummary[],
  filters: CircuitFilterOptions
): ChannelCircuitGroupSummary[] {
  const normalizedQuery = filters.query.trim().toLowerCase()
  const result: ChannelCircuitGroupSummary[] = []

  for (const group of groups) {
    if (filters.group !== 'all' && group.group !== filters.group) {
      continue
    }
    const channels = group.channels.filter((channel) => {
      if (filters.protectedOnly && !channel.auto_ban) {
        return false
      }
      if (!matchesHealthFilter(channel, filters.health)) {
        return false
      }
      return matchesSearchQuery(group.group, channel, normalizedQuery)
    })
    if (channels.length === 0) {
      continue
    }
    result.push({
      ...group,
      channels,
    })
  }

  return result
}
