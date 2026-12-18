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
import { zodResolver } from '@hookform/resolvers/zod'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { AlertTriangle, Play, Search, Sparkles, Trash2 } from 'lucide-react'
import { type ReactNode, useEffect, useMemo, useState } from 'react'
import { useForm } from 'react-hook-form'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { z } from 'zod'

import { Dialog } from '@/components/dialog'
import { ErrorState } from '@/components/error-state'
import { GroupBadge } from '@/components/group-badge'
import { LoadingState } from '@/components/loading-state'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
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
import { Switch } from '@/components/ui/switch'
import { Textarea } from '@/components/ui/textarea'
import { handleServerError } from '@/lib/handle-server-error'

import {
  getIQCheckConfig,
  triggerIQCheckRun,
  updateIQCheckConfig,
} from '../api'
import {
  IQ_CHECK_DEFAULT_INTERVAL_MINUTES,
  IQ_CHECK_EXAMPLE_PROMPT,
  IQ_CHECK_INTERVAL_PRESETS,
  IQ_CHECK_MAX_INTERVAL_MINUTES,
  IQ_CHECK_MIN_INTERVAL_MINUTES,
  IQ_CHECK_REASONING_EFFORT_OPTIONS,
  IQ_CHECK_RETENTION_DAYS,
} from '../constants'
import type {
  IQCheckGroupOption,
  IQCheckReasoningEffort,
  IQCheckTarget,
} from '../types'

const DEFAULT_MODEL_VALUE = '__default__'
const DEFAULT_EFFORT_VALUE = '__default__'

type SelectedGroupTargetState = {
  model: string
  reasoning_effort: IQCheckReasoningEffort
}

const iqCheckConfigSchema = z.object({
  enabled: z.boolean(),
  interval_minutes: z
    .number()
    .int()
    .min(IQ_CHECK_MIN_INTERVAL_MINUTES)
    .max(IQ_CHECK_MAX_INTERVAL_MINUTES),
  prompt: z.string().max(16000),
})

type IQCheckConfigFormValues = z.infer<typeof iqCheckConfigSchema>

interface IQCheckConfigDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  onSaved?: () => void
}

export function IQCheckConfigDialog(props: IQCheckConfigDialogProps) {
  const { t } = useTranslation()
  const queryClient = useQueryClient()

  const [groupSearch, setGroupSearch] = useState('')
  const [selectedTargets, setSelectedTargets] = useState<
    Record<string, SelectedGroupTargetState>
  >({})

  const configQuery = useQuery({
    queryKey: ['iq-check-config'],
    queryFn: getIQCheckConfig,
    enabled: props.open,
    staleTime: 0,
  })

  const form = useForm<IQCheckConfigFormValues>({
    resolver: zodResolver(iqCheckConfigSchema),
    defaultValues: {
      enabled: false,
      interval_minutes: IQ_CHECK_DEFAULT_INTERVAL_MINUTES,
      prompt: '',
    },
  })

  const availableGroups = useMemo(
    () => configQuery.data?.available_groups ?? [],
    [configQuery.data?.available_groups]
  )
  const retentionDays =
    configQuery.data?.retention_days ?? IQ_CHECK_RETENTION_DAYS

  useEffect(() => {
    if (!props.open || !configQuery.data) {
      return
    }
    const cfg = configQuery.data.config
    form.reset({
      enabled: cfg.enabled,
      interval_minutes:
        cfg.interval_minutes || IQ_CHECK_DEFAULT_INTERVAL_MINUTES,
      prompt: cfg.prompt ?? '',
    })
    const nextTargets: Record<string, SelectedGroupTargetState> = {}
    for (const target of cfg.targets ?? []) {
      if (!target.group) continue
      nextTargets[target.group] = {
        model: target.model ?? '',
        reasoning_effort: target.reasoning_effort ?? '',
      }
    }
    setSelectedTargets(nextTargets)
  }, [props.open, configQuery.data, form])

  const groupByName = useMemo(() => {
    const map = new Map<string, IQCheckGroupOption>()
    for (const option of availableGroups) {
      map.set(option.group, option)
    }
    return map
  }, [availableGroups])

  const unavailableSelectedGroups = useMemo(
    () =>
      Object.keys(selectedTargets).filter((groupName) => {
        const option = groupByName.get(groupName)
        return !option || option.channel_count === 0
      }),
    [selectedTargets, groupByName]
  )

  const filteredGroups = useMemo(() => {
    const query = groupSearch.trim().toLowerCase()
    if (!query) {
      return availableGroups
    }
    return availableGroups.filter((option) => {
      const desc = option.description ? t(option.description).toLowerCase() : ''
      return option.group.toLowerCase().includes(query) || desc.includes(query)
    })
  }, [availableGroups, groupSearch, t])

  const selectedCount = Object.keys(selectedTargets).length

  const buildTargetList = (): IQCheckTarget[] =>
    Object.entries(selectedTargets)
      .map(([group, target]) => ({
        group,
        model: target.model.trim(),
        reasoning_effort: target.reasoning_effort,
      }))
      .sort((a, b) => a.group.localeCompare(b.group))

  const saveMutation = useMutation({
    mutationFn: async (input: {
      values: IQCheckConfigFormValues
      runAfterSave: boolean
    }) => {
      const targets = buildTargetList()
      const trimmedPrompt = input.values.prompt.trim()
      if (input.values.enabled || input.runAfterSave) {
        if (!trimmedPrompt) {
          throw new Error(t('Please enter a prompt asking the AI to draw HTML'))
        }
        if (targets.length === 0) {
          throw new Error(t('Please select at least one group'))
        }
      }
      if (unavailableSelectedGroups.length > 0) {
        throw new Error(
          t('Please remove groups with no available channels before saving')
        )
      }

      await updateIQCheckConfig({
        enabled: input.values.enabled,
        interval_minutes: input.values.interval_minutes,
        prompt: trimmedPrompt,
        targets,
      })

      if (input.runAfterSave) {
        await triggerIQCheckRun()
      }
      return input.runAfterSave
    },
    onSuccess: async (ranImmediately) => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['iq-check-config'] }),
        queryClient.invalidateQueries({ queryKey: ['iq-check-results'] }),
      ])
      toast.success(
        ranImmediately
          ? t('Settings saved and IQ check started')
          : t('IQ check settings saved')
      )
      props.onSaved?.()
      props.onOpenChange(false)
    },
    onError: (error) => {
      handleServerError(error, t('Failed to save IQ check settings'))
    },
  })

  const toggleGroup = (groupName: string, checked: boolean) => {
    setSelectedTargets((prev) => {
      const next = { ...prev }
      if (checked) {
        if (!(groupName in next)) {
          next[groupName] = { model: '', reasoning_effort: '' }
        }
      } else {
        delete next[groupName]
      }
      return next
    })
  }

  const updateGroupModel = (groupName: string, model: string) => {
    setSelectedTargets((prev) => ({
      ...prev,
      [groupName]: {
        model,
        reasoning_effort: prev[groupName]?.reasoning_effort ?? '',
      },
    }))
  }

  const updateGroupReasoningEffort = (
    groupName: string,
    reasoningEffort: IQCheckReasoningEffort
  ) => {
    setSelectedTargets((prev) => ({
      ...prev,
      [groupName]: {
        model: prev[groupName]?.model ?? '',
        reasoning_effort: reasoningEffort,
      },
    }))
  }

  const reasoningEffortItems = useMemo(
    () =>
      IQ_CHECK_REASONING_EFFORT_OPTIONS.map((option) => ({
        value: option.value,
        label: t(option.labelKey),
      })),
    [t]
  )

  const enabledValue = form.watch('enabled')
  const intervalValue = form.watch('interval_minutes')
  const promptValue = form.watch('prompt')

  const handleFormSubmit = (runAfterSave: boolean) => {
    void form.handleSubmit((values) => {
      saveMutation.mutate({ values, runAfterSave })
    })()
  }

  let dialogBody: ReactNode
  if (configQuery.isLoading) {
    dialogBody = <LoadingState message={t('Loading settings...')} />
  } else if (configQuery.isError) {
    dialogBody = (
      <ErrorState
        description={t('Failed to load IQ check settings')}
        onRetry={() => void configQuery.refetch()}
      />
    )
  } else {
    dialogBody = (
      <form
        className='flex flex-col gap-5'
        onSubmit={(event) => {
          event.preventDefault()
          handleFormSubmit(false)
        }}
      >
        <div className='flex items-center justify-between gap-4 rounded-lg border px-3.5 py-3'>
          <div className='space-y-0.5'>
            <Label htmlFor='iq-check-enabled' className='text-sm font-medium'>
              {t('Enable scheduled IQ check')}
            </Label>
            <p className='text-muted-foreground text-xs'>
              {t(
                'Automatically route checks by group channel priority on the configured schedule.'
              )}
            </p>
          </div>
          <Switch
            id='iq-check-enabled'
            checked={enabledValue}
            onCheckedChange={(checked) =>
              form.setValue('enabled', checked, { shouldDirty: true })
            }
          />
        </div>

        <div className='space-y-2'>
          <Label htmlFor='iq-check-interval'>
            {t('Check interval (minutes)')}
          </Label>
          <div className='flex flex-wrap items-center gap-2'>
            <Input
              id='iq-check-interval'
              type='number'
              min={IQ_CHECK_MIN_INTERVAL_MINUTES}
              max={IQ_CHECK_MAX_INTERVAL_MINUTES}
              className='w-32 tabular-nums'
              value={Number.isNaN(intervalValue) ? '' : intervalValue}
              onChange={(event) => {
                const parsed = Number.parseInt(event.target.value, 10)
                form.setValue(
                  'interval_minutes',
                  Number.isNaN(parsed) ? 0 : parsed,
                  { shouldDirty: true, shouldValidate: true }
                )
              }}
            />
            <div className='flex flex-wrap items-center gap-1.5'>
              {IQ_CHECK_INTERVAL_PRESETS.map((preset) => (
                <Button
                  key={preset.minutes}
                  type='button'
                  size='xs'
                  variant={
                    intervalValue === preset.minutes ? 'secondary' : 'outline'
                  }
                  onClick={() =>
                    form.setValue('interval_minutes', preset.minutes, {
                      shouldDirty: true,
                      shouldValidate: true,
                    })
                  }
                >
                  {t(preset.labelKey)}
                </Button>
              ))}
            </div>
          </div>
          {form.formState.errors.interval_minutes ? (
            <p className='text-destructive text-xs'>
              {t('Check interval must be between 10 and 10080 minutes')}
            </p>
          ) : null}
        </div>

        <div className='space-y-2'>
          <div className='flex flex-wrap items-center justify-between gap-2'>
            <Label htmlFor='iq-check-prompt'>{t('HTML drawing prompt')}</Label>
            <Button
              type='button'
              size='xs'
              variant='ghost'
              onClick={() =>
                form.setValue('prompt', IQ_CHECK_EXAMPLE_PROMPT, {
                  shouldDirty: true,
                })
              }
            >
              <Sparkles className='size-3.5' aria-hidden='true' />
              <span>{t('Fill example prompt')}</span>
            </Button>
          </div>
          <Textarea
            id='iq-check-prompt'
            rows={4}
            value={promptValue}
            onChange={(event) =>
              form.setValue('prompt', event.target.value, {
                shouldDirty: true,
              })
            }
            placeholder={t(
              'Ask the model to generate a single self-contained HTML page to render and compare...'
            )}
          />
          <p className='text-muted-foreground text-xs'>
            {t(
              'Tip: Asking for a single self-contained HTML document (inline CSS/SVG/JS) produces the most reliable previews.'
            )}
          </p>
        </div>

        <div className='space-y-2.5'>
          <div className='flex flex-wrap items-center justify-between gap-2'>
            <div className='flex items-center gap-2'>
              <Label>{t('Target groups')}</Label>
              <Badge variant='secondary' className='tabular-nums'>
                {t('{{count}} selected', { count: selectedCount })}
              </Badge>
            </div>

            <div className='relative w-56'>
              <Search
                className='text-muted-foreground pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2'
                aria-hidden='true'
              />
              <Input
                type='search'
                value={groupSearch}
                onChange={(event) => setGroupSearch(event.target.value)}
                placeholder={t('Search groups...')}
                className='h-8 pl-8 text-xs'
              />
            </div>
          </div>

          <p className='text-muted-foreground text-xs'>
            {t(
              'Each check automatically routes to enabled channels in the group according to channel priority.'
            )}
          </p>

          {unavailableSelectedGroups.length > 0 ? (
            <div className='border-destructive/40 bg-destructive/5 flex flex-col gap-1.5 rounded-lg border p-2.5 text-xs'>
              <div className='text-destructive flex items-center gap-1.5 font-medium'>
                <AlertTriangle className='size-3.5' aria-hidden='true' />
                <span>
                  {t(
                    'Some selected groups no longer exist or have no enabled channels'
                  )}
                </span>
              </div>
              <div className='flex flex-wrap gap-1.5'>
                {unavailableSelectedGroups.map((groupName) => (
                  <Button
                    key={groupName}
                    type='button'
                    size='xs'
                    variant='outline'
                    onClick={() => toggleGroup(groupName, false)}
                  >
                    <span>{groupName}</span>
                    <Trash2 className='size-3' aria-hidden='true' />
                  </Button>
                ))}
              </div>
            </div>
          ) : null}

          <div className='max-h-64 divide-y overflow-y-auto rounded-lg border'>
            {filteredGroups.length === 0 ? (
              <p className='text-muted-foreground py-8 text-center text-xs'>
                {t('No matching groups')}
              </p>
            ) : (
              filteredGroups.map((groupOption) => {
                const isChecked = groupOption.group in selectedTargets
                const isDisabled = groupOption.channel_count === 0 && !isChecked
                const targetState = selectedTargets[groupOption.group]
                const selectedModel = targetState?.model ?? ''
                const selectedEffort = targetState?.reasoning_effort ?? ''
                const groupDesc = groupOption.description
                  ? t(groupOption.description)
                  : ''
                const defaultModelLabel = groupOption.default_model
                  ? t('Default test model ({{model}})', {
                      model: groupOption.default_model,
                    })
                  : t('Default test model')

                const modelOptions = [
                  { value: DEFAULT_MODEL_VALUE, label: defaultModelLabel },
                  ...groupOption.models.map((modelName) => ({
                    value: modelName,
                    label: modelName,
                  })),
                ]
                if (
                  selectedModel &&
                  !groupOption.models.includes(selectedModel)
                ) {
                  modelOptions.push({
                    value: selectedModel,
                    label: selectedModel,
                  })
                }

                return (
                  <div
                    key={groupOption.group}
                    className='flex flex-wrap items-center justify-between gap-2 px-3 py-2'
                  >
                    <label
                      className={
                        isDisabled
                          ? 'flex min-w-0 flex-1 cursor-not-allowed items-center gap-2.5 opacity-60'
                          : 'flex min-w-0 flex-1 cursor-pointer items-center gap-2.5'
                      }
                    >
                      <Checkbox
                        checked={isChecked}
                        disabled={isDisabled}
                        onCheckedChange={(checked) =>
                          toggleGroup(groupOption.group, checked === true)
                        }
                      />
                      <div className='min-w-0 flex-1'>
                        <div className='flex flex-wrap items-center gap-1.5'>
                          <GroupBadge group={groupOption.group} />
                          {groupDesc ? (
                            <span className='text-muted-foreground truncate text-xs'>
                              {groupDesc}
                            </span>
                          ) : null}
                          <Badge
                            variant={
                              groupOption.channel_count > 0
                                ? 'secondary'
                                : 'outline'
                            }
                            className='shrink-0 text-[10px] font-normal tabular-nums'
                          >
                            {groupOption.channel_count > 0
                              ? t('{{count}} channels', {
                                  count: groupOption.channel_count,
                                })
                              : t('No enabled channels')}
                          </Badge>
                        </div>
                      </div>
                    </label>

                    {isChecked ? (
                      <div className='flex flex-wrap items-center gap-2'>
                        <div className='w-48 shrink-0'>
                          {groupOption.models.length > 0 ? (
                            <Select
                              items={modelOptions}
                              value={selectedModel || DEFAULT_MODEL_VALUE}
                              onValueChange={(value) => {
                                if (!value) return
                                updateGroupModel(
                                  groupOption.group,
                                  value === DEFAULT_MODEL_VALUE ? '' : value
                                )
                              }}
                            >
                              <SelectTrigger
                                aria-label={t('Model for {{group}}', {
                                  group: groupOption.group,
                                })}
                                size='sm'
                                className='h-7 w-full text-xs'
                              >
                                <SelectValue />
                              </SelectTrigger>
                              <SelectContent alignItemWithTrigger={false}>
                                <SelectGroup>
                                  {modelOptions.map((option) => (
                                    <SelectItem
                                      key={option.value}
                                      value={option.value}
                                    >
                                      {option.label}
                                    </SelectItem>
                                  ))}
                                </SelectGroup>
                              </SelectContent>
                            </Select>
                          ) : (
                            <Input
                              value={selectedModel}
                              onChange={(event) =>
                                updateGroupModel(
                                  groupOption.group,
                                  event.target.value
                                )
                              }
                              placeholder={defaultModelLabel}
                              className='h-7 text-xs'
                            />
                          )}
                        </div>

                        <div className='w-36 shrink-0'>
                          <Select
                            items={reasoningEffortItems}
                            value={selectedEffort || DEFAULT_EFFORT_VALUE}
                            onValueChange={(value) => {
                              if (!value) return
                              const matched =
                                IQ_CHECK_REASONING_EFFORT_OPTIONS.find(
                                  (item) => item.value === value
                                )
                              updateGroupReasoningEffort(
                                groupOption.group,
                                (matched?.effort ??
                                  '') as IQCheckReasoningEffort
                              )
                            }}
                          >
                            <SelectTrigger
                              aria-label={t('Reasoning effort for {{group}}', {
                                group: groupOption.group,
                              })}
                              size='sm'
                              className='h-7 w-full text-xs'
                            >
                              <SelectValue />
                            </SelectTrigger>
                            <SelectContent alignItemWithTrigger={false}>
                              <SelectGroup>
                                {reasoningEffortItems.map((option) => (
                                  <SelectItem
                                    key={option.value}
                                    value={option.value}
                                  >
                                    {option.label}
                                  </SelectItem>
                                ))}
                              </SelectGroup>
                            </SelectContent>
                          </Select>
                        </div>
                      </div>
                    ) : null}
                  </div>
                )
              })
            )}
          </div>
        </div>
      </form>
    )
  }

  return (
    <Dialog
      open={props.open}
      onOpenChange={props.onOpenChange}
      title={t('IQ Check Settings')}
      description={
        retentionDays === 1
          ? t(
              'Configure scheduled HTML drawing checks for selected groups. Generated HTML is kept for 1 day and deleted automatically afterward.'
            )
          : t(
              'Configure scheduled HTML drawing checks for selected groups. Generated HTML is kept for {{days}} days and deleted automatically afterward.',
              { days: retentionDays }
            )
      }
      contentClassName='sm:max-w-4xl max-h-[90vh]'
      footer={
        <div className='flex w-full flex-wrap items-center justify-end gap-2'>
          <Button
            type='button'
            variant='outline'
            disabled={saveMutation.isPending}
            onClick={() => props.onOpenChange(false)}
          >
            {t('Cancel')}
          </Button>
          <Button
            type='button'
            variant='secondary'
            disabled={saveMutation.isPending || configQuery.isLoading}
            onClick={() => handleFormSubmit(false)}
          >
            {t('Save')}
          </Button>
          <Button
            type='button'
            disabled={saveMutation.isPending || configQuery.isLoading}
            onClick={() => handleFormSubmit(true)}
          >
            <Play className='size-3.5' aria-hidden='true' />
            <span>{t('Save & Run Now')}</span>
          </Button>
        </div>
      }
    >
      {dialogBody}
    </Dialog>
  )
}
