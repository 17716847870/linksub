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

import {
  buildGroupRatioExprPricingChanges,
  buildPricingChanges,
  type ModelPricingConfig,
} from '../api'
import {
  applyPriceSyncSelections,
  applyPricingDraft,
  pricingFromDraft,
  pricingOptions,
  pricingRow,
} from '../pricing'

describe('shared model pricing', () => {
  it('preserves explicit zero prices and cache-write configuration', () => {
    expect(
      pricingFromDraft({
        name: 'example',
        billingMode: 'per-token',
        ratio: '0',
        completionRatio: '2',
        cacheRatio: '0',
        createCacheRatio: '1.25',
      })
    ).toEqual({
      'billing_setting.billing_mode': 'ratio',
      ModelRatio: 0,
      CompletionRatio: 2,
      CacheRatio: 0,
      CreateCacheRatio: 1.25,
    })
    expect(
      pricingFromDraft({
        name: 'example',
        billingMode: 'per-request',
        price: '',
      })
    ).not.toHaveProperty('ModelPrice')
    expect(
      pricingFromDraft({
        name: 'example',
        billingMode: 'per-request',
        price: '0',
      })
    ).toHaveProperty('ModelPrice', 0)
  })

  it('keeps token and task expressions intact through both editing and sync', () => {
    for (const expression of [
      'len <= 200000 ? tier("short", p * 2 + cr * 0.2 + cc * 2.5) : tier("long", p * 4)',
      'tier("base", u("seconds") * 0.4)',
    ]) {
      const values = {
        'billing_setting.billing_mode': 'tiered_expr',
        'billing_setting.billing_expr': expression,
        ModelRatio: 1,
      }
      expect(pricingFromDraft(pricingRow('example', values))).toEqual(values)
    }
  })

  it('does not persist another model’s built-in display expression when editing one price', () => {
    const options = pricingOptions({
      ModelPrice: '{"edited":1}',
      BillingMode: '{"builtin":"tiered_expr"}',
      BillingExpr: '{"builtin":"tier(\\"base\\", p * 2)"}',
    })
    const snapshot: ModelPricingConfig = {
      options,
      empty_version: 'empty',
      entries: [
        {
          model_name: 'edited',
          version: 'v1',
          configured: { ModelPrice: 1 },
          effective: { ModelPrice: 1 },
        },
        {
          model_name: 'builtin',
          version: 'empty',
          configured: {},
          effective: {
            'billing_setting.billing_mode': 'tiered_expr',
            'billing_setting.billing_expr': 'tier("base", p * 2)',
          },
        },
      ],
    }
    const after = applyPricingDraft(options, {
      name: 'edited',
      billingMode: 'per-request',
      price: '2',
    })
    expect(buildPricingChanges(snapshot, options, after)).toEqual([
      {
        model_name: 'edited',
        expected_version: 'v1',
        pricing: { ModelPrice: 2, 'billing_setting.billing_mode': 'ratio' },
      },
    ])
  })

  it('clears conflicting expression settings when a fixed price is selected for sync', () => {
    const options = pricingOptions({
      ModelRatio: '{"example":1}',
      CreateCacheRatio: '{"example":1.25}',
      BillingMode: '{"example":"tiered_expr"}',
      BillingExpr: '{"example":"tier(\\"base\\", p * 2)"}',
    })
    const after = applyPriceSyncSelections(options, {
      example: { model_price: 0 },
    })
    expect(JSON.parse(after.ModelPrice)).toEqual({ example: 0 })
    expect(JSON.parse(after.ModelRatio)).toEqual({})
    expect(JSON.parse(after.CreateCacheRatio)).toEqual({})
    expect(JSON.parse(after['billing_setting.billing_expr'])).toEqual({})
    expect(JSON.parse(after['billing_setting.billing_mode'])).toEqual({
      example: 'ratio',
    })
  })

  it('rejects invalid prices instead of silently coercing them', () => {
    for (const price of ['-1', 'NaN', 'Infinity', 'invalid']) {
      expect(() =>
        pricingFromDraft({ name: 'example', billingMode: 'per-request', price })
      ).toThrow()
    }
  })

  it('reads expression drafts from the form fields over loaded option keys', () => {
    const options = pricingOptions({
      'billing_setting.billing_mode': '{}',
      'billing_setting.billing_expr': '{}',
      BillingMode: '{"example":"tiered_expr"}',
      BillingExpr: '{"example":"tier(\\"base\\", p * 2)"}',
    })
    expect(JSON.parse(options['billing_setting.billing_expr'])).toEqual({
      example: 'tier("base", p * 2)',
    })
    expect(JSON.parse(options['billing_setting.billing_mode'])).toEqual({
      example: 'tiered_expr',
    })
  })
})

it('tracks nested provider prices by model, preserves :: in model names, and ignores key order', () => {
  const key = 'billing_setting.plugin_billing_expr'
  const before = pricingOptions({
    [key]: JSON.stringify({
      'alpha::shared::model': 'u("seconds")',
      'beta::shared::model': 'u("credits")',
      'alpha::other': '1',
    }),
  })
  const snapshot: ModelPricingConfig = {
    options: before,
    empty_version: 'empty',
    entries: [
      {
        model_name: 'shared::model',
        version: 'v1',
        configured: { [key]: { alpha: 'u("seconds")', beta: 'u("credits")' } },
        effective: {},
      },
    ],
  }
  const reordered = {
    ...before,
    [key]: JSON.stringify({
      'alpha::other': '1',
      'beta::shared::model': 'u("credits")',
      'alpha::shared::model': 'u("seconds")',
    }),
  }
  expect(buildPricingChanges(snapshot, before, reordered)).toEqual([])
  const after = {
    ...before,
    [key]: JSON.stringify({
      'beta::shared::model': 'u("credits") * 2',
      'alpha::other': '1',
    }),
  }
  expect(buildPricingChanges(snapshot, before, after)).toEqual([
    {
      model_name: 'shared::model',
      expected_version: 'v1',
      pricing: { [key]: { beta: 'u("credits") * 2' } },
    },
  ])
  const draft = pricingRow('shared::model', snapshot.entries[0].configured)
  expect(pricingFromDraft(draft)[key]).toEqual(
    snapshot.entries[0].configured[key]
  )
  expect(
    pricingRow('alpha::model', {
      ModelPrice: 0.25,
      'billing_setting.plugin_billing_expr': { beta: 'u("images")' },
    })
  ).toMatchObject({
    name: 'alpha::model',
    price: '0.25',
    billingMode: 'per-request',
  })
})

it('retains provider overrides during model-only price synchronization', () => {
  const key = 'billing_setting.plugin_billing_expr'
  const options = pricingOptions({
    [key]: JSON.stringify({ 'alpha::example': 'u("seconds") * 2' }),
  })
  const after = applyPriceSyncSelections(options, {
    example: { billing_expr: 'tier("base", u("seconds"))' },
  })
  expect(after[key]).toEqual(options[key])
})

it('commits source provider edits while preserving target providers during batch copy', () => {
  const key = 'billing_setting.plugin_billing_expr'
  const options = pricingOptions({
    [key]: JSON.stringify({ 'alpha::source': '1', 'beta::target': '2' }),
  })
  const after = applyPricingDraft(
    options,
    {
      name: 'source',
      billingMode: 'tiered_expr',
      billingExpr: 'tier("base", u("seconds"))',
      pluginBillingExpr: { alpha: '3' },
    },
    ['source', 'target']
  )
  expect(JSON.parse(after[key])).toEqual({
    'alpha::source': '3',
    'beta::target': '2',
  })
})

it('tracks per-model group ratio overrides, ignores key order, and preserves them on upstream sync', () => {
  const key = 'billing_setting.group_ratio_expr'
  const peakExpr = 'hour("Asia/Shanghai") >= 9 ? 0.15 : 0.2'
  const before = pricingOptions({
    [key]: JSON.stringify({
      'b::deepseek-v4-flash': peakExpr,
      'vip::other': '0.1',
    }),
  })
  const snapshot: ModelPricingConfig = {
    options: before,
    empty_version: 'empty',
    entries: [
      {
        model_name: 'deepseek-v4-flash',
        version: 'v1',
        configured: { [key]: { b: peakExpr } },
        effective: {},
      },
    ],
  }
  const reordered = {
    ...before,
    [key]: JSON.stringify({
      'vip::other': '0.1',
      'b::deepseek-v4-flash': peakExpr,
    }),
  }
  expect(buildPricingChanges(snapshot, before, reordered)).toEqual([])

  const after = {
    ...before,
    [key]: JSON.stringify({
      'b::deepseek-v4-flash': '0.15',
      'vip::other': '0.1',
    }),
  }
  expect(buildPricingChanges(snapshot, before, after)).toEqual([
    {
      model_name: 'deepseek-v4-flash',
      expected_version: 'v1',
      pricing: { [key]: { b: '0.15' } },
    },
  ])

  const draft = pricingRow('deepseek-v4-flash', snapshot.entries[0].configured)
  expect(pricingFromDraft(draft)[key]).toEqual({ b: peakExpr })

  const synced = applyPriceSyncSelections(before, {
    'deepseek-v4-flash': { billing_expr: 'tier("base", p * 0.3 + c * 1.2)' },
  })
  expect(synced[key]).toEqual(before[key])
})

it('diffs only group_ratio_expr per model without promoting built-in expressions', () => {
  const key = 'billing_setting.group_ratio_expr'
  const generalExpr = 'hour("Asia/Shanghai") >= 9 ? 0.15 : 0.2'
  const userExpr = 'hour("Asia/Shanghai") >= 9 ? 0.13 : 0.17'
  const beforeJson = JSON.stringify({
    'ds::deepseek-v4.1-flash': generalExpr,
    'vip=>ds::legacy-model': '0.1',
  })
  const snapshot: ModelPricingConfig = {
    options: pricingOptions({
      'billing_setting.billing_mode': JSON.stringify({
        'deepseek-v4.1-flash': 'tiered_expr',
        'gpt-5': 'tiered_expr',
      }),
      'billing_setting.billing_expr': JSON.stringify({
        'deepseek-v4.1-flash': 'tier("base", p * 1 + c * 4)',
        'gpt-5': 'tier("base", p * 2 + c * 8)',
      }),
      [key]: beforeJson,
    }),
    empty_version: 'empty',
    entries: [
      {
        model_name: 'deepseek-v4.1-flash',
        version: 'v-ds',
        configured: {
          'billing_setting.billing_mode': 'tiered_expr',
          'billing_setting.billing_expr': 'tier("base", p * 1 + c * 4)',
          [key]: { ds: generalExpr },
        },
        effective: {},
      },
      {
        model_name: 'gpt-5',
        version: 'v-gpt5',
        configured: {},
        effective: {
          'billing_setting.billing_mode': 'tiered_expr',
          'billing_setting.billing_expr': 'tier("base", p * 2 + c * 8)',
        },
      },
      {
        model_name: 'legacy-model',
        version: 'v-legacy',
        configured: {
          ModelRatio: 1,
          [key]: { 'vip=>ds': '0.1' },
        },
        effective: {},
      },
    ],
  }

  expect(
    buildGroupRatioExprPricingChanges(snapshot, beforeJson, beforeJson)
  ).toEqual([])

  const afterJson = JSON.stringify({
    'ds::deepseek-v4.1-flash': generalExpr,
    'vip=>ds::deepseek-v4.1-flash': userExpr,
    'vip=>ds::gpt-5': '0.5',
  })

  expect(
    buildGroupRatioExprPricingChanges(snapshot, beforeJson, afterJson)
  ).toEqual([
    {
      model_name: 'deepseek-v4.1-flash',
      expected_version: 'v-ds',
      pricing: {
        'billing_setting.billing_mode': 'tiered_expr',
        'billing_setting.billing_expr': 'tier("base", p * 1 + c * 4)',
        [key]: { ds: generalExpr, 'vip=>ds': userExpr },
      },
    },
    {
      model_name: 'legacy-model',
      expected_version: 'v-legacy',
      pricing: { ModelRatio: 1 },
    },
    {
      model_name: 'gpt-5',
      expected_version: 'v-gpt5',
      pricing: { [key]: { 'vip=>ds': '0.5' } },
    },
  ])
})
