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
import { describe, expect, it } from 'vitest'

import type { PricingModel } from '../../types'
import {
  DEEPSEEK_PEAK_CONDITION,
  buildGroupRatioScope,
  evaluateGroupRatioExpr,
  formatGroupRatioScope,
  getEffectiveModelGroupRatio,
  parseGroupRatioBranches,
  parseGroupRatioScope,
  resolveGroupRatioForTier,
  splitGroupRatioExprKey,
  validateGroupRatioExpr,
} from '../group-ratio-expr'
import { getDisplayGroupRatio } from '../model-helpers'

const DEEPSEEK_GROUP_B_EXPR = `${DEEPSEEK_PEAK_CONDITION} ? 0.15 : 0.2`

describe('group-ratio-expr', () => {
  it('evaluates peak and off-peak ratios deterministically in Asia/Shanghai', () => {
    // 2026-12-07 is Monday: 02:00 UTC = 10:00 CST (peak), 05:00 UTC = 13:00 CST (off-peak)
    const peak = new Date('2026-12-07T02:00:00Z')
    const offPeak = new Date('2026-12-07T05:00:00Z')
    const weekend = new Date('2026-12-06T02:00:00Z')

    expect(evaluateGroupRatioExpr(DEEPSEEK_GROUP_B_EXPR, peak)).toBe(0.15)
    expect(evaluateGroupRatioExpr(DEEPSEEK_GROUP_B_EXPR, offPeak)).toBe(0.2)
    expect(evaluateGroupRatioExpr(DEEPSEEK_GROUP_B_EXPR, weekend)).toBe(0.2)
    expect(evaluateGroupRatioExpr('0', peak)).toBe(0)
  })

  it('rejects token variables, request functions, and negative results', () => {
    expect(validateGroupRatioExpr('')).toMatchObject({ valid: false })
    expect(validateGroupRatioExpr('p * 0.2')).toMatchObject({ valid: false })
    expect(
      validateGroupRatioExpr('header("x-group") == "b" ? 0.1 : 0.2')
    ).toMatchObject({
      valid: false,
    })
    expect(validateGroupRatioExpr('tier("base", 0.2)')).toMatchObject({
      valid: false,
    })
    expect(validateGroupRatioExpr('-0.1')).toMatchObject({ valid: false })
  })

  it('parses conditional branches and aligns per-tier ratios for DeepSeek peak/off-peak', () => {
    const branches = parseGroupRatioBranches(DEEPSEEK_GROUP_B_EXPR)
    expect(branches).toEqual([
      {
        conditionText: DEEPSEEK_PEAK_CONDITION,
        ratio: 0.15,
        isFallback: false,
      },
      { conditionText: '', ratio: 0.2, isFallback: true },
    ])

    // Real conditionText values produced by readTimeTokenPricing wrap positive
    // conditions in parentheses and negate fallback branches with `!(...)`.
    const peakTierCondition = `(${DEEPSEEK_PEAK_CONDITION})`
    const offPeakTierCondition = `!(${DEEPSEEK_PEAK_CONDITION})`
    expect(
      resolveGroupRatioForTier(DEEPSEEK_GROUP_B_EXPR, peakTierCondition, 0.2)
    ).toBe(0.15)
    expect(
      resolveGroupRatioForTier(
        DEEPSEEK_GROUP_B_EXPR,
        offPeakTierCondition,
        0.15
      )
    ).toBe(0.2)
    expect(
      resolveGroupRatioForTier(
        DEEPSEEK_GROUP_B_EXPR,
        `${peakTierCondition} && len <= 200000`,
        0.2
      )
    ).toBe(0.15)

    // Semantically equivalent inverted override and explicit 0 ratio.
    const invertedZeroExpr = `!(${DEEPSEEK_PEAK_CONDITION}) ? 0 : 0.15`
    expect(
      resolveGroupRatioForTier(invertedZeroExpr, peakTierCondition, 0)
    ).toBe(0.15)
    expect(
      resolveGroupRatioForTier(invertedZeroExpr, offPeakTierCondition, 0.15)
    ).toBe(0)

    // Partial overlap (morning-only override vs full peak tier) falls back to activeRatio.
    const morningOnlyExpr =
      'weekday("Asia/Shanghai") >= 1 && weekday("Asia/Shanghai") <= 5 && hour("Asia/Shanghai") >= 9 && hour("Asia/Shanghai") < 12 ? 0.15 : 0.2'
    expect(
      resolveGroupRatioForTier(morningOnlyExpr, peakTierCondition, 0.2)
    ).toBe(0.2)
    expect(
      resolveGroupRatioForTier(morningOnlyExpr, offPeakTierCondition, 0.15)
    ).toBe(0.2)

    // Non-time tier condition falls back to activeRatio.
    expect(
      resolveGroupRatioForTier(DEEPSEEK_GROUP_B_EXPR, 'len <= 200000', 0.2)
    ).toBe(0.2)
  })

  it('uses model-group override in getEffectiveModelGroupRatio and getDisplayGroupRatio', () => {
    const model: PricingModel = {
      id: 1,
      model_name: 'deepseek-v4-flash',
      quota_type: 0,
      model_ratio: 1,
      completion_ratio: 4,
      enable_groups: ['a', 'b'],
      group_ratio: { a: 0.4, b: 0.2 },
      group_ratio_expr: { b: DEEPSEEK_GROUP_B_EXPR },
    }
    const peak = new Date('2026-12-07T02:00:00Z')
    const offPeak = new Date('2026-12-07T05:00:00Z')

    expect(getEffectiveModelGroupRatio(model, 'a', undefined, peak)).toBe(0.4)
    expect(getEffectiveModelGroupRatio(model, 'b', undefined, peak)).toBe(0.15)
    expect(getEffectiveModelGroupRatio(model, 'b', undefined, offPeak)).toBe(
      0.2
    )

    expect(getDisplayGroupRatio(model, 'a', peak)).toBe(0.4)
    expect(getDisplayGroupRatio(model, 'b', peak)).toBe(0.15)
    expect(getDisplayGroupRatio(model, 'b', offPeak)).toBe(0.2)
    expect(getDisplayGroupRatio(model, undefined, peak)).toBe(0.15)
    expect(getDisplayGroupRatio(model, undefined, offPeak)).toBe(0.2)
  })

  it('splits group::model keys and parses user=>billing scopes while preserving :: in model names', () => {
    expect(splitGroupRatioExprKey('b::deepseek-v4-flash')).toEqual([
      'b',
      'deepseek-v4-flash',
    ])
    expect(splitGroupRatioExprKey('partner=>b::deepseek-v4-flash')).toEqual([
      'partner=>b',
      'deepseek-v4-flash',
    ])
    expect(splitGroupRatioExprKey('b::ns::model')).toEqual(['b', 'ns::model'])
    expect(splitGroupRatioExprKey('::model')).toBeNull()
    expect(splitGroupRatioExprKey('b::')).toBeNull()
    expect(splitGroupRatioExprKey('=>b::model')).toBeNull()
    expect(splitGroupRatioExprKey('partner=>::model')).toBeNull()
    expect(splitGroupRatioExprKey('a=>b=>c::model')).toBeNull()
    expect(splitGroupRatioExprKey('no-separator')).toBeNull()

    expect(buildGroupRatioScope('', 'b')).toBe('b')
    expect(buildGroupRatioScope('partner', 'b')).toBe('partner=>b')
    expect(parseGroupRatioScope('b')).toEqual({
      userGroup: '',
      billingGroup: 'b',
    })
    expect(parseGroupRatioScope('partner=>b')).toEqual({
      userGroup: 'partner',
      billingGroup: 'b',
    })
    expect(parseGroupRatioScope('=>b')).toBeNull()
    expect(parseGroupRatioScope('partner=>')).toBeNull()
    expect(parseGroupRatioScope('a=>b=>c')).toBeNull()
    expect(formatGroupRatioScope('b')).toBe('b')
    expect(formatGroupRatioScope('partner=>b')).toBe('partner → b')
  })
})
