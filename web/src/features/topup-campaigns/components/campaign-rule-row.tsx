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
import { Trash2 } from 'lucide-react'
import { useTranslation } from 'react-i18next'

import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'

import {
  draftToRule,
  formatCampaignRuleSummary,
  type CampaignRuleDraft,
} from '../lib/rules'
import type { TopUpCampaignBonusType, TopUpCampaignMatchType } from '../types'

interface CampaignRuleRowProps {
  index: number
  draft: CampaignRuleDraft
  canRemove: boolean
  currencyLabel: string
  quotaStep: number
  locale?: string
  disabled?: boolean
  onChange: (next: CampaignRuleDraft) => void
  onRemove: () => void
}

export function CampaignRuleRow(props: CampaignRuleRowProps) {
  const { t } = useTranslation()
  const draft = props.draft
  const previewRule = draftToRule(draft)
  const hasPreviewAmount =
    previewRule.match_type === 'exact'
      ? Boolean(previewRule.match_quota && previewRule.match_quota > 0)
      : Boolean(
          (previewRule.min_quota && previewRule.min_quota > 0) ||
          (previewRule.max_quota && previewRule.max_quota > 0)
        )
  const hasPreviewBonus =
    previewRule.bonus_type === 'fixed'
      ? Boolean(previewRule.bonus_quota && previewRule.bonus_quota > 0)
      : Boolean(previewRule.bonus_percent && previewRule.bonus_percent > 0)

  const matchTypeOptions = [
    { value: 'exact', label: t('Exact amount') },
    { value: 'range', label: t('Amount range') },
  ]
  const bonusTypeOptions = [
    { value: 'fixed', label: t('Fixed amount') },
    { value: 'percent', label: t('Percentage (%)') },
  ]
  const minBoundaryOptions = [
    { value: 'gte', label: '≥' },
    { value: 'gt', label: '>' },
  ]
  const maxBoundaryOptions = [
    { value: 'lte', label: '≤' },
    { value: 'lt', label: '<' },
  ]

  const matchAmountId = `${draft.id}-match-amount`
  const minAmountId = `${draft.id}-min-amount`
  const maxAmountId = `${draft.id}-max-amount`
  const bonusValueId = `${draft.id}-bonus-value`

  return (
    <div className='bg-muted/20 space-y-3 rounded-lg border p-3'>
      <div className='flex items-center justify-between gap-2'>
        <div className='flex flex-wrap items-center gap-2'>
          <span className='text-muted-foreground text-xs font-medium'>
            {t('Rule #{{index}}', { index: props.index + 1 })}
          </span>
          {hasPreviewAmount && hasPreviewBonus && (
            <Badge variant='secondary' className='font-normal'>
              {formatCampaignRuleSummary(previewRule, t, props.locale)}
            </Badge>
          )}
        </div>
        <Button
          type='button'
          variant='ghost'
          size='icon-xs'
          aria-label={t('Remove rule')}
          disabled={props.disabled || !props.canRemove}
          onClick={props.onRemove}
        >
          <Trash2 className='h-3.5 w-3.5' aria-hidden='true' />
        </Button>
      </div>

      <div className='grid grid-cols-1 gap-3 sm:grid-cols-2'>
        <div className='space-y-1.5'>
          <Label>{t('Match condition')}</Label>
          <Select
            items={matchTypeOptions}
            value={draft.match_type}
            disabled={props.disabled}
            onValueChange={(value) => {
              const nextType: TopUpCampaignMatchType =
                value === 'range' ? 'range' : 'exact'
              props.onChange({ ...draft, match_type: nextType })
            }}
          >
            <SelectTrigger aria-label={t('Match condition')} className='w-full'>
              <SelectValue />
            </SelectTrigger>
            <SelectContent alignItemWithTrigger={false}>
              <SelectGroup>
                {matchTypeOptions.map((option) => (
                  <SelectItem key={option.value} value={option.value}>
                    {option.label}
                  </SelectItem>
                ))}
              </SelectGroup>
            </SelectContent>
          </Select>
        </div>

        <div className='space-y-1.5'>
          <Label>{t('Bonus type')}</Label>
          <Select
            items={bonusTypeOptions}
            value={draft.bonus_type}
            disabled={props.disabled}
            onValueChange={(value) => {
              const nextType: TopUpCampaignBonusType =
                value === 'percent' ? 'percent' : 'fixed'
              props.onChange({ ...draft, bonus_type: nextType })
            }}
          >
            <SelectTrigger aria-label={t('Bonus type')} className='w-full'>
              <SelectValue />
            </SelectTrigger>
            <SelectContent alignItemWithTrigger={false}>
              <SelectGroup>
                {bonusTypeOptions.map((option) => (
                  <SelectItem key={option.value} value={option.value}>
                    {option.label}
                  </SelectItem>
                ))}
              </SelectGroup>
            </SelectContent>
          </Select>
        </div>
      </div>

      {draft.match_type === 'exact' ? (
        <div className='grid grid-cols-1 gap-3 sm:grid-cols-2'>
          <div className='space-y-1.5'>
            <Label htmlFor={matchAmountId}>
              {t('Recharge amount ({{currency}})', {
                currency: props.currencyLabel,
              })}
            </Label>
            <Input
              id={matchAmountId}
              type='number'
              min={0}
              step={props.quotaStep}
              value={draft.match_amount}
              placeholder='10'
              disabled={props.disabled}
              onChange={(event) =>
                props.onChange({ ...draft, match_amount: event.target.value })
              }
            />
          </div>

          <div className='space-y-1.5'>
            <Label htmlFor={bonusValueId}>
              {draft.bonus_type === 'fixed'
                ? t('Bonus amount ({{currency}})', {
                    currency: props.currencyLabel,
                  })
                : t('Bonus percentage (%)')}
            </Label>
            <Input
              id={bonusValueId}
              type='number'
              min={0}
              max={draft.bonus_type === 'percent' ? 1000 : undefined}
              step={draft.bonus_type === 'fixed' ? props.quotaStep : 0.01}
              value={
                draft.bonus_type === 'fixed'
                  ? draft.bonus_amount
                  : draft.bonus_percent
              }
              placeholder={draft.bonus_type === 'fixed' ? '1' : '5'}
              disabled={props.disabled}
              onChange={(event) =>
                props.onChange(
                  draft.bonus_type === 'fixed'
                    ? { ...draft, bonus_amount: event.target.value }
                    : { ...draft, bonus_percent: event.target.value }
                )
              }
            />
          </div>
        </div>
      ) : (
        <div className='space-y-3'>
          <div className='grid grid-cols-1 gap-3 sm:grid-cols-2'>
            <div className='space-y-1.5'>
              <Label htmlFor={minAmountId}>
                {t('Min amount ({{currency}})', {
                  currency: props.currencyLabel,
                })}
              </Label>
              <div className='flex gap-1.5'>
                <Select
                  items={minBoundaryOptions}
                  value={draft.min_exclusive ? 'gt' : 'gte'}
                  disabled={props.disabled}
                  onValueChange={(value) =>
                    props.onChange({
                      ...draft,
                      min_exclusive: value === 'gt',
                    })
                  }
                >
                  <SelectTrigger
                    aria-label={t('Minimum bound comparison')}
                    className='w-16 shrink-0'
                  >
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent alignItemWithTrigger={false}>
                    <SelectGroup>
                      {minBoundaryOptions.map((option) => (
                        <SelectItem key={option.value} value={option.value}>
                          {option.label}
                        </SelectItem>
                      ))}
                    </SelectGroup>
                  </SelectContent>
                </Select>
                <Input
                  id={minAmountId}
                  type='number'
                  min={0}
                  step={props.quotaStep}
                  value={draft.min_amount}
                  placeholder={t('No minimum')}
                  disabled={props.disabled}
                  onChange={(event) =>
                    props.onChange({
                      ...draft,
                      min_amount: event.target.value,
                    })
                  }
                />
              </div>
            </div>

            <div className='space-y-1.5'>
              <Label htmlFor={maxAmountId}>
                {t('Max amount ({{currency}})', {
                  currency: props.currencyLabel,
                })}
              </Label>
              <div className='flex gap-1.5'>
                <Select
                  items={maxBoundaryOptions}
                  value={draft.max_exclusive ? 'lt' : 'lte'}
                  disabled={props.disabled}
                  onValueChange={(value) =>
                    props.onChange({
                      ...draft,
                      max_exclusive: value === 'lt',
                    })
                  }
                >
                  <SelectTrigger
                    aria-label={t('Maximum bound comparison')}
                    className='w-16 shrink-0'
                  >
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent alignItemWithTrigger={false}>
                    <SelectGroup>
                      {maxBoundaryOptions.map((option) => (
                        <SelectItem key={option.value} value={option.value}>
                          {option.label}
                        </SelectItem>
                      ))}
                    </SelectGroup>
                  </SelectContent>
                </Select>
                <Input
                  id={maxAmountId}
                  type='number'
                  min={0}
                  step={props.quotaStep}
                  value={draft.max_amount}
                  placeholder={t('No maximum')}
                  disabled={props.disabled}
                  onChange={(event) =>
                    props.onChange({
                      ...draft,
                      max_amount: event.target.value,
                    })
                  }
                />
              </div>
            </div>
          </div>

          <div className='space-y-1.5'>
            <Label htmlFor={bonusValueId}>
              {draft.bonus_type === 'fixed'
                ? t('Bonus amount ({{currency}})', {
                    currency: props.currencyLabel,
                  })
                : t('Bonus percentage (%)')}
            </Label>
            <Input
              id={bonusValueId}
              type='number'
              min={0}
              max={draft.bonus_type === 'percent' ? 1000 : undefined}
              step={draft.bonus_type === 'fixed' ? props.quotaStep : 0.01}
              value={
                draft.bonus_type === 'fixed'
                  ? draft.bonus_amount
                  : draft.bonus_percent
              }
              placeholder={draft.bonus_type === 'fixed' ? '7' : '10'}
              disabled={props.disabled}
              onChange={(event) =>
                props.onChange(
                  draft.bonus_type === 'fixed'
                    ? { ...draft, bonus_amount: event.target.value }
                    : { ...draft, bonus_percent: event.target.value }
                )
              }
            />
          </div>
        </div>
      )}
    </div>
  )
}
