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
import { AlertTriangle, ChevronDown, Plus, Trash2 } from 'lucide-react'
import { useCallback, useEffect, useId, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { StaticDataTable } from '@/components/data-table/static/static-data-table'
import { StaticRowActions } from '@/components/data-table/static/static-row-actions'
import { Dialog } from '@/components/dialog'
import { EmptyState } from '@/components/empty-state'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card'
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from '@/components/ui/collapsible'
import { Combobox } from '@/components/ui/combobox'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { Textarea } from '@/components/ui/textarea'
import { useBillingTime } from '@/features/pricing/hooks/use-billing-time'
import { formatBillingCondition } from '@/features/pricing/lib/billing-expression/condition-display'
import {
  DEEPSEEK_PEAK_CONDITION,
  GROUP_RATIO_SCOPE_SEPARATOR,
  buildGroupRatioScope,
  parseGroupRatioBranches,
  parseGroupRatioExprMap,
  parseGroupRatioScope,
  splitGroupRatioExprKey,
  validateGroupRatioExpr,
} from '@/features/pricing/lib/group-ratio-expr'

import { safeJsonParse } from '../utils/json-parser'

export type RegistryEntry = {
  name: string
  ratio: number
}

type StaticGroupOverrideRow = {
  kind: 'group'
  key: string
  targetGroup: string
  ratio: number
}

type ModelGroupOverrideRow = {
  kind: 'model'
  key: string
  exprKey: string
  targetGroup: string
  model: string
  expression: string
}

type SpecialRatioOverrideRow = StaticGroupOverrideRow | ModelGroupOverrideRow

type OverrideDraft =
  | { kind: 'group'; targetGroup: string; ratio: number }
  | { kind: 'model'; targetGroup: string; model: string; expression: string }

type GroupOverrideRulesProps = {
  registry: RegistryEntry[]
  groupGroupRatio: string
  groupRatioExpr?: string
  modelOptions?: string[]
  modelsByGroup?: Record<string, string[]>
  onChange: (field: string, value: string) => void
}

const sectionCardClassName = 'min-w-0 shadow-none'
const sectionHeaderClassName = 'gap-2 border-b'

function parseNestedRatioMap(
  value: string
): Record<string, Record<string, number>> {
  return safeJsonParse<Record<string, Record<string, number>>>(value, {
    fallback: {},
    silent: true,
  })
}

type GroupNameSelectProps = {
  id?: string
  options: string[]
  value: string | null
  placeholder: string
  onValueChange: (value: string) => void
  className?: string
}

function GroupNameSelect(props: GroupNameSelectProps) {
  const options = useMemo(() => {
    if (props.value && !props.options.includes(props.value)) {
      return [props.value, ...props.options]
    }
    return props.options
  }, [props.options, props.value])

  return (
    <Combobox
      id={props.id}
      options={options.map((name) => ({ value: name, label: name }))}
      value={props.value}
      onValueChange={(value) => {
        if (value) props.onValueChange(value)
      }}
      className={props.className ?? 'w-48'}
      placeholder={props.placeholder}
      aria-label={props.placeholder}
    />
  )
}

function formatScheduleSummary(
  expression: string,
  t: (key: string) => string,
  language: string
): string | null {
  const branches = parseGroupRatioBranches(expression)
  if (!branches || branches.length <= 1) return null
  return branches
    .map((branch) => {
      if (branch.isFallback) {
        return `${t('Other')}: ${branch.ratio}x`
      }
      const condLabel =
        formatBillingCondition(branch.conditionText, t, language) ??
        branch.conditionText
      return `${condLabel}: ${branch.ratio}x`
    })
    .join(' · ')
}

export function GroupOverrideRules(props: GroupOverrideRulesProps) {
  const { t, i18n } = useTranslation()
  const { onChange } = props
  const addUserGroupInputId = useId()
  const [userGroupDialogOpen, setUserGroupDialogOpen] = useState(false)
  const [userGroupInput, setUserGroupInput] = useState<string | null>(null)
  const [overrideDialogOpen, setOverrideDialogOpen] = useState(false)
  const [overrideUserGroup, setOverrideUserGroup] = useState<string | null>(
    null
  )
  const [overrideEditData, setOverrideEditData] =
    useState<SpecialRatioOverrideRow | null>(null)

  const registryNames = useMemo(
    () => props.registry.map((entry) => entry.name),
    [props.registry]
  )

  const baseRatioByName = useMemo(() => {
    const map = new Map<string, number>()
    for (const entry of props.registry) map.set(entry.name, entry.ratio)
    return map
  }, [props.registry])

  const groupRatioMap = useMemo(
    () => parseNestedRatioMap(props.groupGroupRatio),
    [props.groupGroupRatio]
  )

  const exprMap = useMemo(
    () => parseGroupRatioExprMap(props.groupRatioExpr),
    [props.groupRatioExpr]
  )

  const allExprValues = useMemo(() => Object.values(exprMap), [exprMap])
  const billingTime = useBillingTime(allExprValues)
  const billingNow = useMemo(
    () => (billingTime === undefined ? new Date() : new Date(billingTime)),
    [billingTime]
  )

  const {
    userGroupCards,
    generalModelExprs,
    allModelNames,
    modelsByBillingGroup,
  } = useMemo(() => {
    const generalMap = new Map<string, string>()
    const modelRowsByUser = new Map<string, ModelGroupOverrideRow[]>()
    const knownModels = new Set<string>(props.modelOptions ?? [])
    const groupModelSets = new Map<string, Set<string>>()

    for (const [group, models] of Object.entries(props.modelsByGroup ?? {})) {
      const set = groupModelSets.get(group) ?? new Set<string>()
      for (const model of models) {
        if (!model.trim()) continue
        set.add(model)
        knownModels.add(model)
      }
      groupModelSets.set(group, set)
    }

    for (const [exprKey, expression] of Object.entries(exprMap)) {
      const split = splitGroupRatioExprKey(exprKey)
      if (!split) continue
      const [scope, model] = split
      knownModels.add(model)
      const parsedScope = parseGroupRatioScope(scope)
      if (!parsedScope) continue
      const billingSet =
        groupModelSets.get(parsedScope.billingGroup) ?? new Set<string>()
      billingSet.add(model)
      groupModelSets.set(parsedScope.billingGroup, billingSet)
      if (!parsedScope.userGroup) {
        generalMap.set(`${parsedScope.billingGroup}::${model}`, expression)
        continue
      }
      const list = modelRowsByUser.get(parsedScope.userGroup) ?? []
      list.push({
        kind: 'model',
        key: `model:${exprKey}`,
        exprKey,
        targetGroup: parsedScope.billingGroup,
        model,
        expression,
      })
      modelRowsByUser.set(parsedScope.userGroup, list)
    }

    const orderedUserGroups: string[] = Object.keys(groupRatioMap)
    const seenUserGroups = new Set(orderedUserGroups)
    for (const userGroup of [...modelRowsByUser.keys()].sort((a, b) =>
      a.localeCompare(b)
    )) {
      if (!seenUserGroups.has(userGroup)) {
        orderedUserGroups.push(userGroup)
        seenUserGroups.add(userGroup)
      }
    }

    const cards = orderedUserGroups.map((userGroup) => {
      const staticOverrides = groupRatioMap[userGroup] ?? {}
      const modelRows = modelRowsByUser.get(userGroup) ?? []

      const targetOrder = new Map<string, number>()
      let orderIndex = 0
      for (const targetGroup of Object.keys(staticOverrides)) {
        targetOrder.set(targetGroup, orderIndex)
        orderIndex += 1
      }
      const extraTargets = [
        ...new Set(
          modelRows
            .map((row) => row.targetGroup)
            .filter((targetGroup) => !targetOrder.has(targetGroup))
        ),
      ].sort((a, b) => a.localeCompare(b))
      for (const targetGroup of extraTargets) {
        targetOrder.set(targetGroup, orderIndex)
        orderIndex += 1
      }

      const rows: SpecialRatioOverrideRow[] = [
        ...Object.entries(staticOverrides).map(
          ([targetGroup, ratio]): StaticGroupOverrideRow => ({
            kind: 'group',
            key: `group:${targetGroup}`,
            targetGroup,
            ratio,
          })
        ),
        ...modelRows,
      ]

      rows.sort((left, right) => {
        const groupDiff =
          (targetOrder.get(left.targetGroup) ?? 0) -
          (targetOrder.get(right.targetGroup) ?? 0)
        if (groupDiff !== 0) return groupDiff
        if (left.kind !== right.kind) {
          return left.kind === 'group' ? -1 : 1
        }
        if (left.kind === 'model' && right.kind === 'model') {
          return left.model.localeCompare(right.model)
        }
        return 0
      })

      return { userGroup, overrides: rows }
    })

    const sortedModelsByGroup = new Map<string, string[]>()
    for (const [group, set] of groupModelSets.entries()) {
      sortedModelsByGroup.set(
        group,
        [...set]
          .filter((name) => name.trim() !== '')
          .sort((a, b) => a.localeCompare(b))
      )
    }

    return {
      userGroupCards: cards,
      generalModelExprs: generalMap,
      allModelNames: [...knownModels]
        .filter((name) => name.trim() !== '')
        .sort((a, b) => a.localeCompare(b)),
      modelsByBillingGroup: sortedModelsByGroup,
    }
  }, [groupRatioMap, exprMap, props.modelOptions, props.modelsByGroup])

  const emitGroupMap = useCallback(
    (map: Record<string, Record<string, number>>) => {
      onChange('GroupGroupRatio', JSON.stringify(map, null, 2))
    },
    [onChange]
  )

  const emitExprMap = useCallback(
    (map: Record<string, string>) => {
      onChange('GroupRatioExpr', JSON.stringify(map, null, 2))
    },
    [onChange]
  )

  const handleUserGroupSave = useCallback(() => {
    if (!userGroupInput) return
    const map = parseNestedRatioMap(props.groupGroupRatio)
    if (!map[userGroupInput]) {
      map[userGroupInput] = {}
    }
    emitGroupMap(map)
    setUserGroupDialogOpen(false)
    setUserGroupInput(null)
  }, [userGroupInput, props.groupGroupRatio, emitGroupMap])

  const handleUserGroupDelete = useCallback(
    (userGroup: string) => {
      const map = parseNestedRatioMap(props.groupGroupRatio)
      if (Object.hasOwn(map, userGroup)) {
        delete map[userGroup]
        emitGroupMap(map)
      }

      const nextExprs = parseGroupRatioExprMap(props.groupRatioExpr)
      let exprChanged = false
      for (const exprKey of Object.keys(nextExprs)) {
        const split = splitGroupRatioExprKey(exprKey)
        if (!split) continue
        const parsed = parseGroupRatioScope(split[0])
        if (parsed?.userGroup === userGroup) {
          delete nextExprs[exprKey]
          exprChanged = true
        }
      }
      if (exprChanged) {
        emitExprMap(nextExprs)
      }
    },
    [props.groupGroupRatio, props.groupRatioExpr, emitGroupMap, emitExprMap]
  )

  const handleOverrideAdd = useCallback((userGroup: string) => {
    setOverrideUserGroup(userGroup)
    setOverrideEditData(null)
    setOverrideDialogOpen(true)
  }, [])

  const handleOverrideEdit = useCallback(
    (userGroup: string, override: SpecialRatioOverrideRow) => {
      setOverrideUserGroup(userGroup)
      setOverrideEditData(override)
      setOverrideDialogOpen(true)
    },
    []
  )

  const handleOverrideSave = useCallback(
    (draft: OverrideDraft, previous: SpecialRatioOverrideRow | null) => {
      if (!overrideUserGroup) return
      const nextGroupMap = parseNestedRatioMap(props.groupGroupRatio)
      const nextExprMap = parseGroupRatioExprMap(props.groupRatioExpr)
      let groupMapChanged = false
      let exprMapChanged = false

      if (previous?.kind === 'group') {
        if (
          draft.kind !== 'group' ||
          draft.targetGroup !== previous.targetGroup
        ) {
          if (nextGroupMap[overrideUserGroup]) {
            delete nextGroupMap[overrideUserGroup][previous.targetGroup]
            if (
              draft.kind !== 'group' &&
              Object.keys(nextGroupMap[overrideUserGroup]).length === 0
            ) {
              delete nextGroupMap[overrideUserGroup]
            }
            groupMapChanged = true
          }
        }
      } else if (previous?.kind === 'model') {
        const nextKey =
          draft.kind === 'model'
            ? `${buildGroupRatioScope(overrideUserGroup, draft.targetGroup)}::${draft.model}`
            : ''
        if (previous.exprKey !== nextKey) {
          delete nextExprMap[previous.exprKey]
          exprMapChanged = true
        }
      }

      if (draft.kind === 'group') {
        if (!nextGroupMap[overrideUserGroup]) {
          nextGroupMap[overrideUserGroup] = {}
        }
        nextGroupMap[overrideUserGroup][draft.targetGroup] = draft.ratio
        groupMapChanged = true
      } else {
        const scope = buildGroupRatioScope(overrideUserGroup, draft.targetGroup)
        nextExprMap[`${scope}::${draft.model}`] = draft.expression.trim()
        exprMapChanged = true
      }

      if (groupMapChanged) emitGroupMap(nextGroupMap)
      if (exprMapChanged) emitExprMap(nextExprMap)
      setOverrideDialogOpen(false)
    },
    [
      overrideUserGroup,
      props.groupGroupRatio,
      props.groupRatioExpr,
      emitGroupMap,
      emitExprMap,
    ]
  )

  const handleOverrideDelete = useCallback(
    (userGroup: string, override: SpecialRatioOverrideRow) => {
      if (override.kind === 'group') {
        const map = parseNestedRatioMap(props.groupGroupRatio)
        if (map[userGroup]) {
          delete map[userGroup][override.targetGroup]
          if (Object.keys(map[userGroup]).length === 0) {
            delete map[userGroup]
          }
        }
        emitGroupMap(map)
        return
      }

      const nextExprs = parseGroupRatioExprMap(props.groupRatioExpr)
      if (Object.hasOwn(nextExprs, override.exprKey)) {
        delete nextExprs[override.exprKey]
        emitExprMap(nextExprs)
      }
    },
    [props.groupGroupRatio, props.groupRatioExpr, emitGroupMap, emitExprMap]
  )

  const activeStaticRatios = useMemo(() => {
    if (!overrideUserGroup) return {}
    return groupRatioMap[overrideUserGroup] ?? {}
  }, [groupRatioMap, overrideUserGroup])

  const existingModelExprKeys = useMemo(
    () => new Set(Object.keys(exprMap)),
    [exprMap]
  )

  return (
    <Card className={sectionCardClassName}>
      <CardHeader className={sectionHeaderClassName}>
        <CardTitle>{t('Special ratio rules')}</CardTitle>
        <CardDescription>
          {t(
            'Override ratios for a user group when billed as another group. Set a fixed group-wide ratio or a model-specific fixed/time-based ratio (highest priority).'
          )}
        </CardDescription>
      </CardHeader>
      <CardContent>
        <div className='space-y-4'>
          <Button
            onClick={() => {
              setUserGroupInput(null)
              setUserGroupDialogOpen(true)
            }}
            size='sm'
          >
            <Plus className='mr-2 h-4 w-4' aria-hidden='true' />
            {t('Add user group')}
          </Button>
          {userGroupCards.length === 0 && (
            <EmptyState
              className='min-h-40'
              title={t('No special ratios configured')}
              description={t(
                'Base group ratios apply until you add an override.'
              )}
            />
          )}
          {userGroupCards.length > 0 && (
            <div className='space-y-3'>
              {userGroupCards.map((userGroupData) => (
                <Collapsible key={userGroupData.userGroup} defaultOpen>
                  <div className='rounded-lg border'>
                    <div className='flex items-center justify-between gap-2 p-3'>
                      <CollapsibleTrigger
                        render={
                          <Button
                            variant='ghost'
                            className='h-auto min-w-0 justify-start whitespace-normal'
                          />
                        }
                        aria-label={t('Rules for {{group}}', {
                          group: userGroupData.userGroup,
                        })}
                      >
                        <ChevronDown
                          className='size-4 shrink-0'
                          aria-hidden='true'
                        />
                        <span className='min-w-0 truncate font-semibold'>
                          {userGroupData.userGroup}
                        </span>
                        {!registryNames.includes(userGroupData.userGroup) && (
                          <AlertTriangle
                            className='text-destructive h-4 w-4'
                            aria-label={t('Not in pricing table')}
                          />
                        )}
                        <span className='text-muted-foreground text-sm'>
                          {t('{{count}} override', {
                            count: userGroupData.overrides.length,
                          })}
                        </span>
                      </CollapsibleTrigger>
                      <div className='flex shrink-0 gap-1'>
                        <Button
                          variant='ghost'
                          size='sm'
                          aria-label={t('Add ratio override')}
                          onClick={() =>
                            handleOverrideAdd(userGroupData.userGroup)
                          }
                        >
                          <Plus className='h-4 w-4' aria-hidden='true' />
                        </Button>
                        <Button
                          variant='ghost'
                          size='sm'
                          aria-label={t('Remove {{group}}', {
                            group: userGroupData.userGroup,
                          })}
                          onClick={() =>
                            handleUserGroupDelete(userGroupData.userGroup)
                          }
                        >
                          <Trash2 className='h-4 w-4' aria-hidden='true' />
                        </Button>
                      </div>
                    </div>
                    <CollapsibleContent>
                      {userGroupData.overrides.length > 0 && (
                        <div className='border-t'>
                          <StaticDataTable
                            className='rounded-none border-0'
                            data={userGroupData.overrides}
                            getRowKey={(override) => override.key}
                            columns={[
                              {
                                id: 'target-group',
                                header: t('Billing group'),
                                cellClassName: 'font-medium',
                                cell: (override) => (
                                  <span className='inline-flex max-w-48 items-center gap-1.5'>
                                    <span
                                      className='truncate'
                                      title={override.targetGroup}
                                    >
                                      {override.targetGroup}
                                    </span>
                                    {!registryNames.includes(
                                      override.targetGroup
                                    ) && (
                                      <AlertTriangle
                                        className='text-destructive h-3.5 w-3.5'
                                        aria-label={t('Not in pricing table')}
                                      />
                                    )}
                                  </span>
                                ),
                              },
                              {
                                id: 'model',
                                header: t('Model'),
                                cell: (override) =>
                                  override.kind === 'group' ? (
                                    <span className='text-muted-foreground text-xs'>
                                      {t('All models')}
                                    </span>
                                  ) : (
                                    <Badge
                                      variant='outline'
                                      className='max-w-52 font-mono text-xs'
                                      title={override.model}
                                    >
                                      <span className='truncate'>
                                        {override.model}
                                      </span>
                                    </Badge>
                                  ),
                              },
                              {
                                id: 'ratio',
                                header: t('Ratio'),
                                cell: (override) => {
                                  if (override.kind === 'group') {
                                    const baseRatio = baseRatioByName.get(
                                      override.targetGroup
                                    )
                                    return (
                                      <span className='inline-flex items-center gap-1.5'>
                                        {override.ratio}
                                        {baseRatio !== undefined &&
                                          baseRatio !== override.ratio && (
                                            <span className='text-muted-foreground text-xs'>
                                              {t('(instead of {{ratio}})', {
                                                ratio: baseRatio,
                                              })}
                                            </span>
                                          )}
                                      </span>
                                    )
                                  }

                                  const validation = validateGroupRatioExpr(
                                    override.expression,
                                    billingNow
                                  )
                                  const scheduleText = validation.valid
                                    ? formatScheduleSummary(
                                        override.expression,
                                        t,
                                        i18n.language
                                      )
                                    : null

                                  if (!validation.valid) {
                                    return (
                                      <div className='space-y-1'>
                                        <Badge
                                          variant='destructive'
                                          className='text-xs'
                                        >
                                          {t('Invalid expression')}
                                        </Badge>
                                        <p className='text-muted-foreground max-w-xs truncate font-mono text-xs'>
                                          {override.expression}
                                        </p>
                                      </div>
                                    )
                                  }

                                  return (
                                    <div className='space-y-0.5'>
                                      <div className='flex flex-wrap items-center gap-1.5'>
                                        <span className='font-mono text-sm font-medium'>
                                          {validation.ratio}x
                                        </span>
                                        {scheduleText && (
                                          <Badge
                                            variant='secondary'
                                            className='text-xs'
                                          >
                                            {t('Dynamic')}
                                          </Badge>
                                        )}
                                      </div>
                                      {scheduleText && (
                                        <p className='text-muted-foreground text-xs'>
                                          {scheduleText}
                                        </p>
                                      )}
                                    </div>
                                  )
                                },
                              },
                              {
                                id: 'actions',
                                header: t('Actions'),
                                className: 'text-right',
                                cellClassName: 'text-right',
                                cell: (override) => (
                                  <StaticRowActions
                                    editLabel={t('Edit')}
                                    deleteLabel={t('Delete')}
                                    menuLabel={t('Open menu')}
                                    onEdit={() =>
                                      handleOverrideEdit(
                                        userGroupData.userGroup,
                                        override
                                      )
                                    }
                                    onDelete={() =>
                                      handleOverrideDelete(
                                        userGroupData.userGroup,
                                        override
                                      )
                                    }
                                  />
                                ),
                              },
                            ]}
                          />
                        </div>
                      )}
                    </CollapsibleContent>
                  </div>
                </Collapsible>
              ))}
            </div>
          )}
        </div>
      </CardContent>

      <Dialog
        open={userGroupDialogOpen}
        onOpenChange={setUserGroupDialogOpen}
        title={t('Add user group')}
        description={t(
          'Create a new user group to configure ratio overrides for.'
        )}
        contentHeight='auto'
        bodyClassName='space-y-4'
        footer={
          <>
            <Button
              variant='outline'
              onClick={() => setUserGroupDialogOpen(false)}
            >
              {t('Cancel')}
            </Button>
            <Button onClick={handleUserGroupSave} disabled={!userGroupInput}>
              {t('Add')}
            </Button>
          </>
        }
      >
        <div className='space-y-4 py-4'>
          <div className='space-y-2'>
            <Label htmlFor={addUserGroupInputId}>{t('User group name')}</Label>
            <GroupNameSelect
              id={addUserGroupInputId}
              className='w-full'
              options={registryNames}
              value={userGroupInput}
              placeholder={t('Select a group')}
              onValueChange={setUserGroupInput}
            />
          </div>
        </div>
      </Dialog>

      <GroupOverrideDialog
        open={overrideDialogOpen}
        onOpenChange={setOverrideDialogOpen}
        onSave={handleOverrideSave}
        editData={overrideEditData}
        userGroup={overrideUserGroup}
        groupOptions={registryNames}
        modelOptions={allModelNames}
        modelsByBillingGroup={modelsByBillingGroup}
        filterModelsByGroup={props.modelsByGroup !== undefined}
        baseRatioByName={baseRatioByName}
        staticRatiosByTarget={activeStaticRatios}
        generalModelExprs={generalModelExprs}
        existingModelExprKeys={existingModelExprKeys}
        billingNow={billingNow}
      />
    </Card>
  )
}

type GroupOverrideDialogProps = {
  open: boolean
  onOpenChange: (open: boolean) => void
  onSave: (
    draft: OverrideDraft,
    previous: SpecialRatioOverrideRow | null
  ) => void
  editData: SpecialRatioOverrideRow | null
  userGroup: string | null
  groupOptions: string[]
  modelOptions: string[]
  modelsByBillingGroup: Map<string, string[]>
  filterModelsByGroup: boolean
  baseRatioByName: Map<string, number>
  staticRatiosByTarget: Record<string, number>
  generalModelExprs: Map<string, string>
  existingModelExprKeys: ReadonlySet<string>
  billingNow: Date
}

function GroupOverrideDialog(props: GroupOverrideDialogProps) {
  const { t, i18n } = useTranslation()
  const baseId = useId()
  const [scope, setScope] = useState<'group' | 'model'>('group')
  const [targetGroup, setTargetGroup] = useState<string | null>(null)
  const [ratio, setRatio] = useState('')
  const [modelName, setModelName] = useState('')
  const [expression, setExpression] = useState('')
  const [formError, setFormError] = useState('')

  useEffect(() => {
    if (!props.open) {
      setScope('group')
      setTargetGroup(null)
      setRatio('')
      setModelName('')
      setExpression('')
      setFormError('')
      return
    }

    if (props.editData?.kind === 'model') {
      setScope('model')
      setTargetGroup(props.editData.targetGroup)
      setModelName(props.editData.model)
      setExpression(props.editData.expression)
      setRatio('')
      setFormError('')
      return
    }

    setScope('group')
    setTargetGroup(props.editData?.targetGroup ?? null)
    setRatio(props.editData ? String(props.editData.ratio) : '')
    setModelName('')
    setExpression('')
    setFormError('')
  }, [props.editData, props.open])

  const baseRatio = targetGroup
    ? props.baseRatioByName.get(targetGroup)
    : undefined
  const staticRatio =
    targetGroup && Object.hasOwn(props.staticRatiosByTarget, targetGroup)
      ? props.staticRatiosByTarget[targetGroup]
      : undefined
  let fallbackLiteral = '0.2'
  if (staticRatio !== undefined) {
    fallbackLiteral = String(staticRatio)
  } else if (baseRatio !== undefined) {
    fallbackLiteral = String(baseRatio)
  }

  const trimmedModel = modelName.trim()
  const generalExpr =
    targetGroup && trimmedModel
      ? props.generalModelExprs.get(`${targetGroup}::${trimmedModel}`)
      : undefined

  const generalSchedule = useMemo(() => {
    if (!generalExpr) return null
    const summary = formatScheduleSummary(generalExpr, t, i18n.language)
    if (summary) return summary
    const evaluated = validateGroupRatioExpr(generalExpr, props.billingNow)
    return evaluated.valid ? `${evaluated.ratio}x` : generalExpr
  }, [generalExpr, props.billingNow, t, i18n.language])

  const exprValidation = useMemo(() => {
    if (scope !== 'model') return null
    return validateGroupRatioExpr(expression, props.billingNow)
  }, [scope, expression, props.billingNow])

  const exprSchedule = useMemo(() => {
    if (!exprValidation?.valid) return null
    return formatScheduleSummary(expression, t, i18n.language)
  }, [exprValidation, expression, t, i18n.language])

  const availableModels = useMemo(() => {
    if (!targetGroup) return []
    if (props.filterModelsByGroup) {
      return props.modelsByBillingGroup.get(targetGroup) ?? []
    }
    return props.modelOptions
  }, [
    targetGroup,
    props.filterModelsByGroup,
    props.modelsByBillingGroup,
    props.modelOptions,
  ])

  const modelComboboxOptions = useMemo(() => {
    const names =
      trimmedModel && !availableModels.includes(trimmedModel)
        ? [trimmedModel, ...availableModels]
        : availableModels
    return names.map((name) => ({ value: name, label: name }))
  }, [availableModels, trimmedModel])

  const handleScopeChange = (nextScope: string) => {
    const resolved = nextScope === 'model' ? 'model' : 'group'
    setScope(resolved)
    setFormError('')
    if (resolved === 'model' && !expression.trim() && ratio.trim()) {
      setExpression(ratio.trim())
    }
  }

  const handleSave = () => {
    if (!targetGroup || !props.userGroup) {
      setFormError(t('Select a billing group'))
      return
    }

    if (scope === 'group') {
      if (!ratio.trim()) {
        setFormError(t('Enter a valid ratio'))
        return
      }
      const parsedRatio = Number.parseFloat(ratio)
      if (!Number.isFinite(parsedRatio) || parsedRatio < 0) {
        setFormError(t('Enter a valid ratio'))
        return
      }
      props.onSave(
        { kind: 'group', targetGroup, ratio: parsedRatio },
        props.editData
      )
      return
    }

    if (!trimmedModel) {
      setFormError(t('Select or enter a model name'))
      return
    }
    if (trimmedModel.includes('::')) {
      setFormError(t('Model name cannot contain "::"'))
      return
    }
    if (
      targetGroup.includes('::') ||
      targetGroup.includes(GROUP_RATIO_SCOPE_SEPARATOR) ||
      props.userGroup.includes('::') ||
      props.userGroup.includes(GROUP_RATIO_SCOPE_SEPARATOR)
    ) {
      setFormError(t('Group name cannot contain "::" or "=>"'))
      return
    }

    const candidateKey = `${buildGroupRatioScope(props.userGroup, targetGroup)}::${trimmedModel}`
    const originalKey =
      props.editData?.kind === 'model' ? props.editData.exprKey : null
    if (
      candidateKey !== originalKey &&
      props.existingModelExprKeys.has(candidateKey)
    ) {
      setFormError(t('A rule for this billing group and model already exists'))
      return
    }

    const validation = validateGroupRatioExpr(expression, props.billingNow)
    if (!validation.valid) {
      setFormError(
        validation.errorKey
          ? t(validation.errorKey, validation.errorParams)
          : validation.error
      )
      return
    }

    props.onSave(
      {
        kind: 'model',
        targetGroup,
        model: trimmedModel,
        expression: expression.trim(),
      },
      props.editData
    )
  }

  const billingGroupInputId = `${baseId}-billing-group`
  const ratioInputId = `${baseId}-ratio`
  const ratioHintId = `${baseId}-ratio-hint`
  const modelInputId = `${baseId}-model`
  const exprInputId = `${baseId}-expr`
  const exprHintId = `${baseId}-expr-hint`
  const errorId = `${baseId}-error`

  const originalModelKey =
    props.editData?.kind === 'model' ? props.editData.exprKey : null
  const duplicateModelRule = Boolean(
    scope === 'model' &&
    props.userGroup &&
    targetGroup &&
    trimmedModel &&
    `${buildGroupRatioScope(props.userGroup, targetGroup)}::${trimmedModel}` !==
      originalModelKey &&
    props.existingModelExprKeys.has(
      `${buildGroupRatioScope(props.userGroup, targetGroup)}::${trimmedModel}`
    )
  )

  const parsedGroupRatio = Number.parseFloat(ratio)
  let canSave = false
  if (targetGroup) {
    if (scope === 'group') {
      canSave =
        ratio.trim() !== '' &&
        Number.isFinite(parsedGroupRatio) &&
        parsedGroupRatio >= 0
    } else {
      canSave =
        trimmedModel !== '' &&
        !trimmedModel.includes('::') &&
        !duplicateModelRule &&
        Boolean(exprValidation?.valid)
    }
  }

  const modelHintId = `${baseId}-model-hint`
  let modelPlaceholder = t('Select or enter a model name')
  if (!targetGroup) {
    modelPlaceholder = t('Select a billing group first')
  } else if (props.filterModelsByGroup && availableModels.length === 0) {
    modelPlaceholder = t('No enabled models in this group; enter a model name')
  }

  return (
    <Dialog
      open={props.open}
      onOpenChange={props.onOpenChange}
      title={
        props.editData ? t('Edit ratio override') : t('Add ratio override')
      }
      description={
        props.userGroup
          ? t(
              'Configure a custom ratio for "{{userGroup}}" users when using a specific token group.',
              { userGroup: props.userGroup }
            )
          : t(
              'Configure a custom ratio for when users use a specific token group.'
            )
      }
      contentHeight='auto'
      bodyClassName='space-y-4'
      footer={
        <>
          <Button variant='outline' onClick={() => props.onOpenChange(false)}>
            {t('Cancel')}
          </Button>
          <Button onClick={handleSave} disabled={!canSave}>
            {props.editData ? t('Update') : t('Add')}
          </Button>
        </>
      }
    >
      <div className='space-y-4 py-2'>
        <div className='space-y-2'>
          <Label>{t('Rule scope')}</Label>
          <Tabs value={scope} onValueChange={handleScopeChange}>
            <TabsList className='grid w-full grid-cols-2'>
              <TabsTrigger value='group'>{t('All models (fixed)')}</TabsTrigger>
              <TabsTrigger value='model'>
                {t('Specific model (dynamic)')}
              </TabsTrigger>
            </TabsList>
          </Tabs>
        </div>

        <div className='space-y-2'>
          <Label htmlFor={billingGroupInputId}>{t('Billing group')}</Label>
          <GroupNameSelect
            id={billingGroupInputId}
            className='w-full'
            options={props.groupOptions}
            value={targetGroup}
            placeholder={t('Select a group')}
            onValueChange={(value) => {
              setTargetGroup(value)
              if (props.filterModelsByGroup && trimmedModel) {
                const nextModels = props.modelsByBillingGroup.get(value) ?? []
                if (!nextModels.includes(trimmedModel)) {
                  setModelName('')
                }
              }
              if (formError) setFormError('')
            }}
          />
          <p className='text-muted-foreground text-xs'>
            {t('The token group that will have a custom ratio')}
          </p>
        </div>

        {scope === 'model' && (
          <div className='space-y-2'>
            <Label htmlFor={modelInputId}>{t('Model')}</Label>
            <Combobox
              id={modelInputId}
              aria-label={t('Model')}
              aria-describedby={targetGroup ? modelHintId : undefined}
              aria-invalid={duplicateModelRule || undefined}
              className='w-full'
              options={modelComboboxOptions}
              value={modelName}
              disabled={!targetGroup}
              allowCustomValue
              placeholder={modelPlaceholder}
              onValueChange={(value) => {
                setModelName(value ?? '')
                if (formError) setFormError('')
              }}
            />
            {targetGroup && props.filterModelsByGroup && (
              <p id={modelHintId} className='text-muted-foreground text-xs'>
                {availableModels.length > 0
                  ? t(
                      'Showing {{count}} models in "{{group}}". You can also enter a custom model name.',
                      {
                        count: availableModels.length,
                        group: targetGroup,
                      }
                    )
                  : t(
                      'No enabled models found in "{{group}}". You can enter a model name directly.',
                      { group: targetGroup }
                    )}
              </p>
            )}
            {duplicateModelRule && (
              <p role='alert' className='text-destructive text-xs'>
                {t('A rule for this billing group and model already exists')}
              </p>
            )}
            {generalSchedule && (
              <div className='bg-muted/40 flex flex-wrap items-center justify-between gap-2 rounded-md border px-2.5 py-2 text-xs'>
                <span className='text-muted-foreground min-w-0'>
                  {t('General rule for this model')}:{' '}
                  <span className='text-foreground font-medium'>
                    {generalSchedule}
                  </span>
                </span>
                {generalExpr && (
                  <Button
                    type='button'
                    variant='outline'
                    size='xs'
                    onClick={() => {
                      setExpression(generalExpr)
                      if (formError) setFormError('')
                    }}
                  >
                    {t('Copy general rule')}
                  </Button>
                )}
              </div>
            )}
          </div>
        )}

        {scope === 'group' ? (
          <div className='space-y-2'>
            <Label htmlFor={ratioInputId}>{t('Ratio')}</Label>
            <Input
              id={ratioInputId}
              aria-describedby={ratioHintId}
              value={ratio}
              onChange={(event) => {
                const val = event.target.value
                if (val === '' || !Number.isNaN(Number.parseFloat(val))) {
                  setRatio(val)
                  if (formError) setFormError('')
                }
              }}
              placeholder={baseRatio === undefined ? '0.9' : String(baseRatio)}
            />
            <p id={ratioHintId} className='text-muted-foreground text-xs'>
              {baseRatio !== undefined
                ? t('(instead of {{ratio}})', { ratio: baseRatio })
                : t(
                    'Multiplier applied when {{userGroup}} uses {{targetGroup}}',
                    {
                      userGroup: props.userGroup || t('this user group'),
                      targetGroup: targetGroup || t('this token group'),
                    }
                  )}
            </p>
          </div>
        ) : (
          <div className='space-y-2'>
            <div className='flex flex-wrap items-center justify-between gap-2'>
              <Label htmlFor={exprInputId}>
                {t('Ratio or time expression')}
              </Label>
              {expression.trim() !== '' && exprValidation && (
                <Badge
                  variant={exprValidation.valid ? 'secondary' : 'destructive'}
                  className='font-mono text-xs'
                >
                  {exprValidation.valid
                    ? `${t('Current')}: ${exprValidation.ratio}x`
                    : t('Invalid expression')}
                </Badge>
              )}
            </div>
            <Textarea
              id={exprInputId}
              aria-describedby={
                formError ? `${exprHintId} ${errorId}` : exprHintId
              }
              aria-invalid={
                expression.trim() !== '' &&
                exprValidation &&
                !exprValidation.valid
                  ? true
                  : undefined
              }
              value={expression}
              onChange={(event) => {
                setExpression(event.target.value)
                if (formError) setFormError('')
              }}
              placeholder={t(
                'e.g. 0.15 or hour("Asia/Shanghai") >= 9 ? 0.15 : 0.2'
              )}
              rows={3}
              className='min-h-20 font-mono text-xs'
            />
            <div className='flex flex-wrap items-center gap-1.5'>
              <span className='text-muted-foreground text-xs'>
                {t('Presets')}:
              </span>
              <Button
                type='button'
                variant='outline'
                size='xs'
                onClick={() => {
                  setExpression(
                    `${DEEPSEEK_PEAK_CONDITION} ? 0.15 : ${fallbackLiteral}`
                  )
                  if (formError) setFormError('')
                }}
              >
                {t('DeepSeek peak / off-peak')}
              </Button>
              <Button
                type='button'
                variant='outline'
                size='xs'
                onClick={() => {
                  setExpression(
                    `(hour("Asia/Shanghai") >= 22 || hour("Asia/Shanghai") < 6) ? 0.15 : ${fallbackLiteral}`
                  )
                  if (formError) setFormError('')
                }}
              >
                {t('Night discount')}
              </Button>
            </div>
            <p id={exprHintId} className='text-muted-foreground text-xs'>
              {exprSchedule
                ? exprSchedule
                : t(
                    'Enter a fixed number or a time expression (weekday, hour, minute, month, day). Overrides both group-wide special ratios and general model ratios.'
                  )}
            </p>
            {expression.trim() !== '' &&
              exprValidation &&
              !exprValidation.valid && (
                <p role='alert' className='text-destructive text-xs'>
                  {exprValidation.errorKey
                    ? t(exprValidation.errorKey, exprValidation.errorParams)
                    : exprValidation.error}
                </p>
              )}
          </div>
        )}

        {formError && (
          <p id={errorId} role='alert' className='text-destructive text-xs'>
            {formError}
          </p>
        )}
      </div>
    </Dialog>
  )
}
