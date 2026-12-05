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
import type { PricingModel } from '../types'
import { flattenBinary } from './billing-expression/display'
import { compileBillingExpression } from './billing-expression/parser'
import {
  evaluateBillingCondition,
  evaluateBillingExpression,
} from './billing-expression/runtime'
import {
  TIME_FUNCTIONS,
  expressionDependencies,
  type ExpressionNode,
} from './billing-expression/types'

export const GROUP_RATIO_EXPR_OPTION = 'billing_setting.group_ratio_expr'
export const GROUP_RATIO_SCOPE_SEPARATOR = '=>'

export const DEEPSEEK_PEAK_CONDITION =
  'weekday("Asia/Shanghai") >= 1 && weekday("Asia/Shanghai") <= 5 && ((hour("Asia/Shanghai") >= 9 && hour("Asia/Shanghai") < 12) || (hour("Asia/Shanghai") >= 14 && hour("Asia/Shanghai") < 18))'

const ALLOWED_GROUP_RATIO_FUNCTIONS = new Set<string>([
  ...TIME_FUNCTIONS,
  'min',
  'max',
  'abs',
  'ceil',
  'floor',
])

export type GroupRatioValidationResult =
  | { valid: true; ratio: number }
  | {
      valid: false
      error: string
      errorKey?: string
      errorParams?: Record<string, string>
    }

export type GroupRatioBranch = {
  conditionText: string
  ratio: number
  isFallback: boolean
}

export type ParsedGroupRatioScope = {
  userGroup: string
  billingGroup: string
}

export function buildGroupRatioScope(
  userGroup: string,
  billingGroup: string
): string {
  const trimmedUser = userGroup.trim()
  const trimmedBilling = billingGroup.trim()
  if (!trimmedUser) return trimmedBilling
  return `${trimmedUser}${GROUP_RATIO_SCOPE_SEPARATOR}${trimmedBilling}`
}

export function parseGroupRatioScope(
  scope: string
): ParsedGroupRatioScope | null {
  if (!scope || scope !== scope.trim() || scope.includes('::')) {
    return null
  }
  const sepIndex = scope.indexOf(GROUP_RATIO_SCOPE_SEPARATOR)
  if (sepIndex === -1) {
    return { userGroup: '', billingGroup: scope }
  }
  const userGroup = scope.slice(0, sepIndex)
  const billingGroup = scope.slice(
    sepIndex + GROUP_RATIO_SCOPE_SEPARATOR.length
  )
  if (
    !userGroup ||
    !billingGroup ||
    userGroup !== userGroup.trim() ||
    billingGroup !== billingGroup.trim() ||
    billingGroup.includes(GROUP_RATIO_SCOPE_SEPARATOR)
  ) {
    return null
  }
  return { userGroup, billingGroup }
}

export function formatGroupRatioScope(scope: string): string {
  const parsed = parseGroupRatioScope(scope)
  if (!parsed || !parsed.userGroup) return scope
  return `${parsed.userGroup} → ${parsed.billingGroup}`
}

export function splitGroupRatioExprKey(key: string): [string, string] | null {
  const separator = key.indexOf('::')
  if (separator < 1) return null
  const group = key.slice(0, separator)
  const model = key.slice(separator + 2)
  if (!parseGroupRatioScope(group) || !model.trim() || model !== model.trim()) {
    return null
  }
  return [group, model]
}

export function parseGroupRatioExprMap(value?: string): Record<string, string> {
  const trimmed = value?.trim()
  if (!trimmed) return {}
  try {
    const parsed: unknown = JSON.parse(trimmed)
    if (
      parsed === null ||
      typeof parsed !== 'object' ||
      Array.isArray(parsed)
    ) {
      return {}
    }
    const result: Record<string, string> = {}
    for (const [key, expr] of Object.entries(parsed)) {
      if (typeof expr === 'string') {
        result[key] = expr
      }
    }
    return result
  } catch {
    return {}
  }
}

export function groupRatioExprsEqual(
  left: Record<string, string> = {},
  right: Record<string, string> = {}
): boolean {
  const keys = Object.keys(left)
  return (
    keys.length === Object.keys(right).length &&
    keys.every((key) => Object.hasOwn(right, key) && left[key] === right[key])
  )
}

export function validateGroupRatioExpr(
  expression: string,
  now: Date = new Date()
): GroupRatioValidationResult {
  const trimmed = expression.trim()
  if (!trimmed) {
    return {
      valid: false,
      error: 'Group ratio expression is required',
      errorKey: 'Group ratio expression is required',
    }
  }
  const compiled = compileBillingExpression(trimmed)
  if (compiled.status !== 'ready') {
    return { valid: false, error: compiled.diagnostic.detail }
  }
  if (compiled.variables.size > 0) {
    const disallowed = [...compiled.variables][0]
    return {
      valid: false,
      error: `Unsupported variable in group ratio expression: ${disallowed}`,
      errorKey: 'Unsupported variable in group ratio expression: {{name}}',
      errorParams: { name: disallowed },
    }
  }
  for (const fn of compiled.functions) {
    if (!ALLOWED_GROUP_RATIO_FUNCTIONS.has(fn)) {
      return {
        valid: false,
        error: `Unsupported function in group ratio expression: ${fn}`,
        errorKey: 'Unsupported function in group ratio expression: {{name}}',
        errorParams: { name: fn },
      }
    }
  }
  const evaluated = evaluateBillingExpression(compiled, { now })
  if (evaluated.status !== 'success') {
    return { valid: false, error: evaluated.diagnostic.detail }
  }
  return { valid: true, ratio: evaluated.cost }
}

export function evaluateGroupRatioExpr(
  expression: string,
  now: Date = new Date()
): number | null {
  const result = validateGroupRatioExpr(expression, now)
  return result.valid ? result.ratio : null
}

function tryEvalConstantNumber(
  source: string,
  node: ExpressionNode
): number | null {
  const snippet = source.slice(node.start, node.end).trim()
  if (!snippet) return null
  const compiled = compileBillingExpression(snippet)
  if (compiled.status !== 'ready') return null
  if (compiled.variables.size > 0) return null
  for (const fn of compiled.functions) {
    if ((TIME_FUNCTIONS as readonly string[]).includes(fn)) return null
    if (!ALLOWED_GROUP_RATIO_FUNCTIONS.has(fn)) return null
  }
  const evaluated = evaluateBillingExpression(compiled, {})
  return evaluated.status === 'success' ? evaluated.cost : null
}

/**
 * Extracts a linear chain of time-conditioned ratios (e.g. `cond ? 0.15 : 0.2`)
 * for compact human-readable display. Returns null for arbitrary expressions.
 */
export function parseGroupRatioBranches(
  expression: string
): GroupRatioBranch[] | null {
  const compiled = compileBillingExpression(expression.trim())
  if (compiled.status !== 'ready') return null
  if (compiled.variables.size > 0) return null
  for (const fn of compiled.functions) {
    if (!ALLOWED_GROUP_RATIO_FUNCTIONS.has(fn)) return null
  }

  const branches: GroupRatioBranch[] = []
  let current: ExpressionNode = compiled.ast

  while (current.kind === 'conditional') {
    const yesValue = tryEvalConstantNumber(compiled.source, current.yes)
    if (yesValue === null) return null
    branches.push({
      conditionText: compiled.source
        .slice(current.condition.start, current.condition.end)
        .trim(),
      ratio: yesValue,
      isFallback: false,
    })
    current = current.no
  }

  const fallbackValue = tryEvalConstantNumber(compiled.source, current)
  if (fallbackValue === null) return null
  branches.push({
    conditionText: '',
    ratio: fallbackValue,
    isFallback: true,
  })
  return branches
}

export function getEffectiveModelGroupRatio(
  model: Pick<PricingModel, 'group_ratio' | 'group_ratio_expr'>,
  group: string,
  fallbackGroupRatio?: Record<string, number>,
  now: Date = new Date()
): number {
  const overrideExpr = model.group_ratio_expr?.[group]
  if (overrideExpr) {
    const ratio = evaluateGroupRatioExpr(overrideExpr, now)
    if (ratio !== null) {
      return ratio
    }
  }
  const ratios = fallbackGroupRatio ?? model.group_ratio ?? {}
  const ratio = ratios[group]
  return typeof ratio === 'number' && Number.isFinite(ratio) ? ratio : 1
}

const TIME_FUNCTION_SET = new Set<string>(TIME_FUNCTIONS)
const TIER_RATIO_CACHE_LIMIT = 200
const tierRatioCache = new Map<string, number | null>()

function buildTimeSamples(functions: ReadonlySet<string>): Date[] | null {
  const hasMonth = functions.has('month')
  const hasDay = functions.has('day')
  if (hasMonth && hasDay) return null

  const hasWeekday = functions.has('weekday')
  const minutes = functions.has('minute') ? [0, 15, 30, 45] : [0]
  const dates: Date[] = []

  if (hasMonth) {
    const dayCount = hasWeekday ? 7 : 1
    for (let month = 0; month < 12; month++) {
      for (let day = 1; day <= dayCount; day++) {
        for (let hour = 0; hour < 24; hour++) {
          for (const minute of minutes) {
            dates.push(new Date(Date.UTC(2026, month, day, hour, minute)))
          }
        }
      }
    }
    return dates
  }

  if (hasDay) {
    // Jan 2026 covers days 1..31 as well as all 7 weekdays.
    for (let day = 1; day <= 31; day++) {
      for (let hour = 0; hour < 24; hour++) {
        for (const minute of minutes) {
          dates.push(new Date(Date.UTC(2026, 0, day, hour, minute)))
        }
      }
    }
    return dates
  }

  const dayCount = hasWeekday ? 7 : 1
  // 2026-01-04 is Sunday, with no DST transitions during this week.
  for (let dayOffset = 0; dayOffset < dayCount; dayOffset++) {
    for (let hour = 0; hour < 24; hour++) {
      for (const minute of minutes) {
        dates.push(new Date(Date.UTC(2026, 0, 4 + dayOffset, hour, minute)))
      }
    }
  }
  return dates
}

function computeUniqueGroupRatioForTier(
  overrideExpr: string,
  tierConditionText: string
): number | null {
  const compiledOverride = compileBillingExpression(overrideExpr.trim())
  if (compiledOverride.status !== 'ready') return null
  if (compiledOverride.variables.size > 0) return null

  let overrideHasTime = false
  for (const fn of compiledOverride.functions) {
    if (!ALLOWED_GROUP_RATIO_FUNCTIONS.has(fn)) return null
    if (TIME_FUNCTION_SET.has(fn)) overrideHasTime = true
  }
  if (!overrideHasTime) return null

  const compiledTier = compileBillingExpression(tierConditionText.trim())
  if (compiledTier.status !== 'ready') return null

  const usedFunctions = new Set<string>(compiledOverride.functions)
  const timeConjuncts = flattenBinary(compiledTier.ast, '&&').filter((part) => {
    const deps = expressionDependencies(part)
    if (deps.variables.size > 0) return false
    let hasTime = false
    for (const fn of deps.functions) {
      if (!ALLOWED_GROUP_RATIO_FUNCTIONS.has(fn)) return false
      if (TIME_FUNCTION_SET.has(fn)) hasTime = true
    }
    if (!hasTime) return false
    for (const fn of deps.functions) {
      usedFunctions.add(fn)
    }
    return true
  })
  if (timeConjuncts.length === 0) return null

  const samples = buildTimeSamples(usedFunctions)
  if (!samples) return null

  let matchedRatio: number | null = null
  for (const now of samples) {
    let tierMatches = true
    for (const conjunct of timeConjuncts) {
      if (evaluateBillingCondition(compiledTier, conjunct, now) !== true) {
        tierMatches = false
        break
      }
    }
    if (!tierMatches) continue

    const evaluated = evaluateBillingExpression(compiledOverride, { now })
    if (evaluated.status !== 'success') return null
    if (matchedRatio === null) {
      matchedRatio = evaluated.cost
    } else if (Math.abs(evaluated.cost - matchedRatio) > 1e-12) {
      return null
    }
  }
  return matchedRatio
}

/**
 * Resolves the group ratio for a specific time-conditioned display tier when the
 * group ratio override evaluates to a single constant ratio across every timestamp
 * matching that tier's time condition (e.g., DeepSeek peak/off-peak).
 * Falls back to the current active ratio when the ratio varies within the tier.
 */
export function resolveGroupRatioForTier(
  overrideExpr: string | undefined,
  tierConditionText: string | undefined,
  activeRatio: number
): number {
  if (!overrideExpr?.trim() || !tierConditionText?.trim()) {
    return activeRatio
  }

  const cacheKey = `${overrideExpr}\0${tierConditionText}`
  const cached = tierRatioCache.get(cacheKey)
  if (cached !== undefined) {
    return cached ?? activeRatio
  }

  const resolved = computeUniqueGroupRatioForTier(
    overrideExpr,
    tierConditionText
  )
  if (tierRatioCache.size >= TIER_RATIO_CACHE_LIMIT) {
    tierRatioCache.clear()
  }
  tierRatioCache.set(cacheKey, resolved)
  return resolved ?? activeRatio
}

export function getModelTimeExpressions(
  model: Pick<PricingModel, 'billing_expr' | 'group_ratio_expr'>
): (string | undefined)[] {
  const overrides = model.group_ratio_expr
    ? Object.values(model.group_ratio_expr)
    : []
  if (overrides.length === 0) return [model.billing_expr]
  return [model.billing_expr, ...overrides]
}
