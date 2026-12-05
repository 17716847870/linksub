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
import { useQuery } from '@tanstack/react-query'
import { Plus, Trash2 } from 'lucide-react'
import { useMemo, useState, type Dispatch, type SetStateAction } from 'react'
import { useTranslation } from 'react-i18next'

import { GroupBadge } from '@/components/group-badge'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Combobox } from '@/components/ui/combobox'
import { Field, FieldDescription, FieldLabel } from '@/components/ui/field'
import { Textarea } from '@/components/ui/textarea'
import { useBillingTime } from '@/features/pricing/hooks/use-billing-time'
import { formatBillingCondition } from '@/features/pricing/lib/billing-expression/condition-display'
import {
  DEEPSEEK_PEAK_CONDITION,
  GROUP_RATIO_SCOPE_SEPARATOR,
  buildGroupRatioScope,
  formatGroupRatioScope,
  parseGroupRatioBranches,
  parseGroupRatioScope,
  validateGroupRatioExpr,
} from '@/features/pricing/lib/group-ratio-expr'
import { getGroups } from '@/features/users/api'

const ALL_USERS_VALUE = ''

type GroupRatioExprEditorProps = {
  expressions: Record<string, string>
  onChange: Dispatch<SetStateAction<Record<string, string>>>
  groupRatios: Record<string, number>
}

export function GroupRatioExprEditor(props: GroupRatioExprEditorProps) {
  const { t, i18n } = useTranslation()
  const [selectedUserGroup, setSelectedUserGroup] = useState(ALL_USERS_VALUE)
  const [selectedGroup, setSelectedGroup] = useState('')
  const [groupInputError, setGroupInputError] = useState('')

  const groupsQuery = useQuery({
    queryKey: ['admin-groups'],
    queryFn: async () => {
      const response = await getGroups()
      return Array.isArray(response.data) ? response.data : []
    },
    staleTime: 60 * 1000,
    retry: false,
    meta: { errorToast: false },
  })

  const configuredGroups = useMemo(
    () => Object.keys(props.expressions).sort((a, b) => a.localeCompare(b)),
    [props.expressions]
  )

  const expressionList = useMemo(
    () => Object.values(props.expressions),
    [props.expressions]
  )
  const billingTime = useBillingTime(expressionList)
  const billingNow = useMemo(
    () => (billingTime === undefined ? new Date() : new Date(billingTime)),
    [billingTime]
  )

  const allGroupNames = useMemo(() => {
    const names = new Set<string>([
      ...(groupsQuery.data ?? []),
      ...Object.keys(props.groupRatios),
    ])
    for (const configured of configuredGroups) {
      const parsed = parseGroupRatioScope(configured)
      if (parsed?.userGroup) names.add(parsed.userGroup)
      if (parsed?.billingGroup) names.add(parsed.billingGroup)
    }
    return [...names]
      .filter((name) => name && name !== 'auto')
      .sort((a, b) => a.localeCompare(b))
  }, [groupsQuery.data, props.groupRatios, configuredGroups])

  const userGroupOptions = useMemo(() => {
    const options = [
      { value: ALL_USERS_VALUE, label: t('All users (general)') },
    ]
    for (const name of allGroupNames) {
      options.push({ value: name, label: name })
    }
    return options
  }, [allGroupNames, t])

  const groupOptions = useMemo(() => {
    const trimmedUserGroup = selectedUserGroup.trim()
    return allGroupNames
      .filter((name) => {
        const candidateScope = buildGroupRatioScope(trimmedUserGroup, name)
        return !Object.hasOwn(props.expressions, candidateScope)
      })
      .map((name) => {
        const baseRatio = props.groupRatios[name]
        const label =
          typeof baseRatio === 'number' && Number.isFinite(baseRatio)
            ? `${name} (${baseRatio}x)`
            : name
        return { value: name, label }
      })
  }, [allGroupNames, props.groupRatios, props.expressions, selectedUserGroup])

  const handleAddGroup = () => {
    const userGroup = selectedUserGroup.trim()
    const group = selectedGroup.trim()
    if (!group) {
      setGroupInputError(t('Select or enter a group name'))
      return
    }
    if (
      group.includes('::') ||
      group.includes(GROUP_RATIO_SCOPE_SEPARATOR) ||
      userGroup.includes('::') ||
      userGroup.includes(GROUP_RATIO_SCOPE_SEPARATOR)
    ) {
      setGroupInputError(t('Group name cannot contain "::" or "=>"'))
      return
    }
    const scopeKey = buildGroupRatioScope(userGroup, group)
    if (Object.hasOwn(props.expressions, scopeKey)) {
      setGroupInputError(t('This group already has an override'))
      return
    }
    const baseRatio = props.groupRatios[group]
    const initialExpr =
      typeof baseRatio === 'number' && Number.isFinite(baseRatio)
        ? String(baseRatio)
        : '1'
    props.onChange((current) => ({ ...current, [scopeKey]: initialExpr }))
    setSelectedGroup('')
    setGroupInputError('')
  }

  const handleExpressionChange = (scopeKey: string, value: string) => {
    props.onChange((current) => ({ ...current, [scopeKey]: value }))
  }

  const handleRemoveGroup = (scopeKey: string) => {
    props.onChange((current) => {
      const next = { ...current }
      delete next[scopeKey]
      return next
    })
  }

  return (
    <Field className='rounded-lg border p-3'>
      <div className='space-y-1'>
        <FieldLabel>{t('Group ratio overrides')}</FieldLabel>
        <FieldDescription className='text-xs'>
          {t(
            'Override group ratios for this model with a number or time expression (weekday, hour, minute, month, day). Precedence: user-group model override > user-group special ratio > general model override > base group ratio.'
          )}
        </FieldDescription>
      </div>

      <div className='mt-2 flex flex-col gap-2 sm:flex-row sm:items-start'>
        <div className='min-w-0 sm:w-44 sm:shrink-0'>
          <Combobox
            aria-label={t('User group')}
            options={userGroupOptions}
            value={selectedUserGroup}
            allowCustomValue
            placeholder={t('Select user group (optional)')}
            onValueChange={(value) => {
              setSelectedUserGroup(value ?? '')
              if (groupInputError) setGroupInputError('')
            }}
            className='w-full'
          />
        </div>
        <div className='min-w-0 flex-1'>
          <Combobox
            aria-label={t('Select group')}
            options={groupOptions}
            value={selectedGroup}
            allowCustomValue
            placeholder={t('Select or enter a group name')}
            onValueChange={(value) => {
              setSelectedGroup(value ?? '')
              if (groupInputError) setGroupInputError('')
            }}
            className='w-full'
          />
          {groupInputError && (
            <p role='alert' className='text-destructive mt-1 text-xs'>
              {groupInputError}
            </p>
          )}
        </div>
        <Button
          type='button'
          variant='outline'
          size='sm'
          onClick={handleAddGroup}
          className='shrink-0'
        >
          <Plus data-icon='inline-start' />
          {t('Add group override')}
        </Button>
      </div>

      {configuredGroups.length > 0 && (
        <div className='mt-3 space-y-3'>
          {configuredGroups.map((scopeKey) => {
            const parsedScope = parseGroupRatioScope(scopeKey)
            const userGroup = parsedScope?.userGroup ?? ''
            const billingGroup = parsedScope?.billingGroup ?? scopeKey
            const displayScope = formatGroupRatioScope(scopeKey)
            const expr = props.expressions[scopeKey] ?? ''
            const validation = validateGroupRatioExpr(expr, billingNow)
            const branches = validation.valid
              ? parseGroupRatioBranches(expr)
              : null
            const baseRatio = props.groupRatios[billingGroup]
            const hasBaseRatio =
              typeof baseRatio === 'number' && Number.isFinite(baseRatio)
            const fallbackLiteral = hasBaseRatio ? String(baseRatio) : '0.2'
            const scheduleText =
              branches && branches.length > 1
                ? branches
                    .map((branch) => {
                      if (branch.isFallback) {
                        return `${t('Other')}: ${branch.ratio}x`
                      }
                      const condLabel =
                        formatBillingCondition(
                          branch.conditionText,
                          t,
                          i18n.language
                        ) ?? branch.conditionText
                      return `${condLabel}: ${branch.ratio}x`
                    })
                    .join(' · ')
                : null

            return (
              <div
                key={scopeKey}
                className='bg-muted/20 space-y-2 rounded-md border p-3'
              >
                <div className='flex flex-wrap items-center justify-between gap-2'>
                  <div className='flex flex-wrap items-center gap-2'>
                    {userGroup ? (
                      <>
                        <Badge variant='outline' className='text-xs'>
                          {t('User group: {{group}}', { group: userGroup })}
                        </Badge>
                        <span
                          className='text-muted-foreground text-xs'
                          aria-hidden='true'
                        >
                          →
                        </span>
                      </>
                    ) : (
                      <Badge variant='outline' className='text-xs'>
                        {t('All users')}
                      </Badge>
                    )}
                    <GroupBadge group={billingGroup} size='sm' />
                    {hasBaseRatio && (
                      <span className='text-muted-foreground text-xs'>
                        {t('Default')}: {baseRatio}x
                      </span>
                    )}
                    {validation.valid ? (
                      <Badge variant='secondary' className='font-mono text-xs'>
                        {t('Current')}: {validation.ratio}x
                      </Badge>
                    ) : (
                      <Badge variant='destructive' className='text-xs'>
                        {t('Invalid expression')}
                      </Badge>
                    )}
                  </div>
                  <Button
                    type='button'
                    variant='ghost'
                    size='icon-sm'
                    aria-label={t('Remove group override {{group}}', {
                      group: displayScope,
                    })}
                    onClick={() => handleRemoveGroup(scopeKey)}
                  >
                    <Trash2 className='size-4' />
                  </Button>
                </div>

                <Textarea
                  aria-label={t('Ratio expression for group {{group}}', {
                    group: displayScope,
                  })}
                  aria-invalid={!validation.valid || undefined}
                  data-billing-invalid={validation.valid ? undefined : 'true'}
                  value={expr}
                  onChange={(event) =>
                    handleExpressionChange(scopeKey, event.target.value)
                  }
                  placeholder={t(
                    'e.g. 0.15 or hour("Asia/Shanghai") >= 9 ? 0.15 : 0.2'
                  )}
                  rows={2}
                  className='min-h-16 font-mono text-xs'
                />

                <div className='flex flex-wrap items-center gap-1.5'>
                  <span className='text-muted-foreground text-xs'>
                    {t('Presets')}:
                  </span>
                  <Button
                    type='button'
                    variant='outline'
                    size='xs'
                    onClick={() =>
                      handleExpressionChange(
                        scopeKey,
                        `${DEEPSEEK_PEAK_CONDITION} ? 0.15 : ${fallbackLiteral}`
                      )
                    }
                  >
                    {t('DeepSeek peak / off-peak')}
                  </Button>
                  <Button
                    type='button'
                    variant='outline'
                    size='xs'
                    onClick={() =>
                      handleExpressionChange(
                        scopeKey,
                        `(hour("Asia/Shanghai") >= 22 || hour("Asia/Shanghai") < 6) ? 0.15 : ${fallbackLiteral}`
                      )
                    }
                  >
                    {t('Night discount')}
                  </Button>
                </div>

                {!validation.valid && (
                  <p role='alert' className='text-destructive text-xs'>
                    {validation.errorKey
                      ? t(validation.errorKey, validation.errorParams)
                      : validation.error}
                  </p>
                )}

                {scheduleText && (
                  <p className='text-muted-foreground text-xs'>
                    {scheduleText}
                  </p>
                )}
              </div>
            )
          })}
        </div>
      )}
    </Field>
  )
}
