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
import {
  useId,
  useState,
  type Dispatch,
  type ReactNode,
  type SetStateAction,
} from 'react'
import { useTranslation } from 'react-i18next'

import { Alert, AlertDescription } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import type { ModelPricingPluginVariant } from '@/features/model-pricing/api'
import {
  formatPricingAmount,
  type PricingCurrency,
} from '@/features/model-pricing/currency'
import {
  combineBillingExpr,
  splitBillingExprAndRequestRules,
} from '@/features/pricing/lib/billing-expr'
import { getTaskUsagePriceUnitLabelKey } from '@/features/pricing/lib/dynamic-price'
import { taskExpressionCompatible } from '@/features/pricing/lib/plugin-pricing'
import {
  createDefaultTaskVisualConfig,
  generateTaskExprFromConfig,
  getTaskEnumFields,
  getTaskNumberFields,
  tryParseTaskMatrixConfig,
} from '@/features/pricing/lib/task-expr'
import {
  taskPriceLabel,
  taskUsageUnitLabel,
} from '@/features/pricing/lib/task-price-display'
import { PluginIcon } from '@/features/task-plugins/components/plugin-icon'

import { SettingsSwitchField } from '../components/settings-form-layout'
import { TaskUsagePricingEditor } from './task-usage-pricing-editor'

type TaskPluginPricingEditorProps = {
  variants: ModelPricingPluginVariant[]
  expressions: Record<string, string>
  onChange: Dispatch<SetStateAction<Record<string, string>>>
  modelExpression: string
  modelBillingMode?: 'ratio' | 'tiered_expr'
  currency: PricingCurrency
  children: ReactNode
  ordinaryPricing?: boolean
  onConfigureOrdinaryPricing?: () => void
}

export function TaskPluginPricingEditor(props: TaskPluginPricingEditorProps) {
  const { t, i18n } = useTranslation()
  const id = useId()
  const [selected, setSelected] = useState('__model__')
  const usesExpression = props.modelBillingMode !== 'ratio'
  const incompatible = props.variants.filter((variant) => {
    if (
      variant.stale ||
      !usesExpression ||
      Object.hasOwn(props.expressions, variant.plugin_key) ||
      (variant.builtin && Boolean(variant.effective) && variant.compatible)
    ) {
      return false
    }
    const compatible = taskExpressionCompatible(
      props.modelExpression,
      variant.usage_schema
    )
    if (compatible !== undefined) return !compatible
    return props.modelExpression === variant.effective && !variant.compatible
  })

  if (props.variants.length === 0) return props.children

  return (
    <Tabs
      value={selected}
      onValueChange={(value) => setSelected(String(value))}
    >
      <TabsList
        aria-label={t('Provider')}
        className='max-w-full flex-wrap justify-start group-data-horizontal/tabs:h-auto'
      >
        <TabsTrigger value='__model__'>
          {props.ordinaryPricing ? t('Ordinary OpenAI') : t('Default')}
        </TabsTrigger>
        {!props.ordinaryPricing && props.onConfigureOrdinaryPricing && (
          <TabsTrigger value='__ordinary__'>{t('Ordinary OpenAI')}</TabsTrigger>
        )}
        {props.variants.map((variant) => (
          <TabsTrigger
            key={variant.plugin_key}
            value={variant.plugin_key}
            className='max-w-full min-w-0'
          >
            <PluginIcon
              plugin={{
                key: variant.plugin_key,
                name: variant.plugin_name,
                icon: variant.icon,
              }}
              size={16}
            />
            <span className='truncate' title={variant.plugin_name}>
              {variant.plugin_name}
            </span>
          </TabsTrigger>
        ))}
      </TabsList>
      <TabsContent value='__model__' keepMounted className='space-y-3'>
        {incompatible.length > 0 && (
          <Alert>
            <AlertDescription>
              <p>
                {t(
                  'The model-level expression cannot be evaluated by: {{plugins}}',
                  {
                    plugins: incompatible
                      .map((variant) => variant.plugin_name)
                      .join(', '),
                  }
                )}
              </p>
              <div className='flex flex-wrap gap-1'>
                {incompatible.map((variant) => (
                  <Button
                    key={variant.plugin_key}
                    type='button'
                    variant='link'
                    size='sm'
                    onClick={() => setSelected(variant.plugin_key)}
                  >
                    {variant.plugin_name}
                  </Button>
                ))}
              </div>
            </AlertDescription>
          </Alert>
        )}
        {props.children}
      </TabsContent>
      {!props.ordinaryPricing && props.onConfigureOrdinaryPricing && (
        <TabsContent value='__ordinary__' className='space-y-3'>
          <Alert>
            <AlertDescription>
              {t(
                'Set ordinary OpenAI prices without changing plugin prices. Changes take effect when you save.'
              )}
            </AlertDescription>
          </Alert>
          <Button
            type='button'
            variant='outline'
            onClick={props.onConfigureOrdinaryPricing}
          >
            {t('Configure ordinary OpenAI pricing')}
          </Button>
        </TabsContent>
      )}
      {props.variants.map((variant) => {
        const key = variant.plugin_key
        const separate = Object.hasOwn(props.expressions, key)
        if (variant.stale) {
          return (
            <TabsContent
              key={key}
              value={key}
              keepMounted
              className='space-y-3'
            >
              <Alert>
                <AlertDescription>
                  {t('This provider is unavailable for this model.')}
                </AlertDescription>
              </Alert>
              {separate && (
                <>
                  <code className='bg-muted/30 block max-h-40 overflow-auto rounded-md border p-3 text-xs break-all whitespace-pre-wrap'>
                    {props.expressions[key]}
                  </code>
                  <Button
                    type='button'
                    variant='outline'
                    onClick={() => {
                      props.onChange((current) => {
                        const next = { ...current }
                        delete next[key]
                        return next
                      })
                      setSelected('__model__')
                    }}
                  >
                    {t('Remove saved price')}
                  </Button>
                </>
              )}
            </TabsContent>
          )
        }
        const hasBuiltinDefault = Boolean(variant.builtin && variant.effective)
        let expression = props.modelExpression
        if (separate) {
          expression = props.expressions[key]
        } else if (hasBuiltinDefault) {
          expression = variant.effective
        }
        const split = splitBillingExprAndRequestRules(expression)
        let compatible = taskExpressionCompatible(
          expression,
          variant.usage_schema
        )
        if (!separate && !usesExpression && !hasBuiltinDefault) {
          compatible = true
        } else if (
          compatible === undefined &&
          expression === variant.effective
        ) {
          compatible = variant.compatible
        }
        let modelCompatible = taskExpressionCompatible(
          props.modelExpression,
          variant.usage_schema
        )
        if (
          modelCompatible === undefined &&
          props.modelExpression === variant.effective
        ) {
          modelCompatible = variant.compatible
        }
        let description: string | undefined
        if (!separate) {
          if (hasBuiltinDefault) {
            description = t('Using built-in plugin default pricing')
          } else if (usesExpression) {
            description = t('Use model-level expression')
          } else {
            description = t('Use model-level pricing')
          }
        }
        if (
          props.ordinaryPricing &&
          usesExpression &&
          (!hasBuiltinDefault || separate)
        ) {
          description = t(
            'Plugin expressions are independent from ordinary OpenAI pricing.'
          )
        }
        let summaryParts: string[] = []
        if (
          !separate &&
          (usesExpression || hasBuiltinDefault) &&
          getTaskEnumFields(variant.usage_schema).length === 0
        ) {
          const parsedMatrix = tryParseTaskMatrixConfig(
            split.billingExpr,
            variant.usage_schema
          )
          const firstRow = parsedMatrix?.rows[0]
          if (firstRow) {
            const parts: string[] = []
            for (const [field, definition] of getTaskNumberFields(
              variant.usage_schema
            )) {
              const unitPrice = firstRow.unitPrices[field] ?? 0
              if (unitPrice <= 0) continue
              const label = taskPriceLabel(
                definition.description,
                field,
                i18n.language
              )
              const unit = taskUsageUnitLabel(
                definition,
                i18n.language,
                t(getTaskUsagePriceUnitLabelKey(definition.unit))
              )
              parts.push(
                `${label}: ${formatPricingAmount(unitPrice, props.currency)}/${unit}`
              )
            }
            if (firstRow.constant > 0) {
              parts.push(
                `${t('Additional charge')}: ${formatPricingAmount(firstRow.constant, props.currency)}/${t('request')}`
              )
            }
            summaryParts = parts
          }
        }
        return (
          <TabsContent key={key} value={key} keepMounted className='space-y-3'>
            <SettingsSwitchField
              controlId={`${id}-${key}`}
              checked={separate}
              disabled={Boolean(
                separate && props.ordinaryPricing && usesExpression
              )}
              label={t('Set separately for this provider')}
              description={description}
              onCheckedChange={(checked) =>
                props.onChange((current) => {
                  const next = { ...current }
                  if (!checked) {
                    delete next[key]
                    return next
                  }
                  if (hasBuiltinDefault) {
                    next[key] = variant.effective
                  } else if (usesExpression && modelCompatible) {
                    next[key] = props.modelExpression
                  } else {
                    next[key] = generateTaskExprFromConfig(
                      createDefaultTaskVisualConfig(variant.usage_schema),
                      variant.usage_schema
                    )
                  }
                  return next
                })
              }
            />
            {compatible === false && (
              <Alert>
                <AlertDescription>
                  {t('Not configured for this provider')}
                </AlertDescription>
              </Alert>
            )}
            {compatible === undefined && (
              <Alert>
                <AlertDescription>
                  {t('Expression compatibility will be checked when saving.')}
                </AlertDescription>
              </Alert>
            )}
            {separate ? (
              <TaskUsagePricingEditor
                currency={props.currency}
                billingExpr={split.billingExpr}
                requestRuleExpr={split.requestRuleExpr}
                usageSchema={variant.usage_schema}
                usageExamples={variant.usage_examples}
                onBillingExprChange={(value) =>
                  props.onChange((current) => ({
                    ...current,
                    [key]: combineBillingExpr(
                      value,
                      splitBillingExprAndRequestRules(current[key] ?? '')
                        .requestRuleExpr
                    ),
                  }))
                }
                onRequestRuleExprChange={(value) =>
                  props.onChange((current) => ({
                    ...current,
                    [key]: combineBillingExpr(
                      splitBillingExprAndRequestRules(current[key] ?? '')
                        .billingExpr,
                      value
                    ),
                  }))
                }
              />
            ) : (
              (usesExpression || hasBuiltinDefault) && (
                <div className='bg-muted/30 space-y-2 rounded-md border p-3'>
                  {summaryParts.length > 0 && (
                    <div className='flex flex-wrap gap-x-4 gap-y-1 text-sm font-medium'>
                      {summaryParts.map((part) => (
                        <span key={part}>{part}</span>
                      ))}
                    </div>
                  )}
                  <code className='text-muted-foreground block max-h-40 overflow-auto text-xs break-all whitespace-pre-wrap'>
                    {expression}
                  </code>
                </div>
              )
            )}
          </TabsContent>
        )
      })}
    </Tabs>
  )
}
