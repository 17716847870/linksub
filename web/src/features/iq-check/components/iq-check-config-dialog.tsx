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
  IQ_CHECK_RETENTION_DAYS,
} from '../constants'
import type { IQCheckChannelOption, IQCheckTarget } from '../types'

const DEFAULT_MODEL_VALUE = '__default__'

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

  const [channelSearch, setChannelSearch] = useState('')
  const [selectedTargets, setSelectedTargets] = useState<
    Record<number, string>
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

  const availableChannels = useMemo(
    () => configQuery.data?.available_channels ?? [],
    [configQuery.data?.available_channels]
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
    const nextTargets: Record<number, string> = {}
    for (const target of cfg.targets ?? []) {
      nextTargets[target.channel_id] = target.model ?? ''
    }
    setSelectedTargets(nextTargets)
  }, [props.open, configQuery.data, form])

  const channelById = useMemo(() => {
    const map = new Map<number, IQCheckChannelOption>()
    for (const channel of availableChannels) {
      map.set(channel.id, channel)
    }
    return map
  }, [availableChannels])

  const missingSelectedIds = useMemo(
    () =>
      Object.keys(selectedTargets)
        .map(Number)
        .filter((id) => !channelById.has(id)),
    [selectedTargets, channelById]
  )

  const filteredChannels = useMemo(() => {
    const query = channelSearch.trim().toLowerCase()
    if (!query) {
      return availableChannels
    }
    return availableChannels.filter((channel) => {
      return (
        channel.name.toLowerCase().includes(query) ||
        String(channel.id).includes(query) ||
        channel.group.toLowerCase().includes(query)
      )
    })
  }, [availableChannels, channelSearch])

  const selectedCount = Object.keys(selectedTargets).length

  const buildTargetList = (): IQCheckTarget[] =>
    Object.entries(selectedTargets)
      .map(([id, model]) => ({
        channel_id: Number(id),
        model: model.trim(),
      }))
      .sort((a, b) => a.channel_id - b.channel_id)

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
          throw new Error(t('Please select at least one channel'))
        }
      }
      if (missingSelectedIds.length > 0) {
        throw new Error(
          t('Please remove deleted channels from the selection before saving')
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

  const toggleChannel = (channelId: number, checked: boolean) => {
    setSelectedTargets((prev) => {
      const next = { ...prev }
      if (checked) {
        if (!(channelId in next)) {
          next[channelId] = ''
        }
      } else {
        delete next[channelId]
      }
      return next
    })
  }

  const updateChannelModel = (channelId: number, model: string) => {
    setSelectedTargets((prev) => ({
      ...prev,
      [channelId]: model,
    }))
  }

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
                'Automatically ask selected channels to generate HTML on the configured schedule.'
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
              <Label>{t('Target channels')}</Label>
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
                value={channelSearch}
                onChange={(event) => setChannelSearch(event.target.value)}
                placeholder={t('Search channels...')}
                className='h-8 pl-8 text-xs'
              />
            </div>
          </div>

          {missingSelectedIds.length > 0 ? (
            <div className='border-destructive/40 bg-destructive/5 flex flex-col gap-1.5 rounded-lg border p-2.5 text-xs'>
              <div className='text-destructive flex items-center gap-1.5 font-medium'>
                <AlertTriangle className='size-3.5' aria-hidden='true' />
                <span>
                  {t('Some previously configured channels no longer exist')}
                </span>
              </div>
              <div className='flex flex-wrap gap-1.5'>
                {missingSelectedIds.map((id) => (
                  <Button
                    key={id}
                    type='button'
                    size='xs'
                    variant='outline'
                    onClick={() => toggleChannel(id, false)}
                  >
                    <span>#{id}</span>
                    <Trash2 className='size-3' aria-hidden='true' />
                  </Button>
                ))}
              </div>
            </div>
          ) : null}

          <div className='max-h-64 divide-y overflow-y-auto rounded-lg border'>
            {filteredChannels.length === 0 ? (
              <p className='text-muted-foreground py-8 text-center text-xs'>
                {t('No matching channels')}
              </p>
            ) : (
              filteredChannels.map((channel) => {
                const isChecked = channel.id in selectedTargets
                const selectedModel = selectedTargets[channel.id] ?? ''
                const defaultModelLabel = channel.test_model
                  ? t('Default test model ({{model}})', {
                      model: channel.test_model,
                    })
                  : t('Default test model')

                const modelOptions = [
                  { value: DEFAULT_MODEL_VALUE, label: defaultModelLabel },
                  ...channel.models.map((modelName) => ({
                    value: modelName,
                    label: modelName,
                  })),
                ]
                if (selectedModel && !channel.models.includes(selectedModel)) {
                  modelOptions.push({
                    value: selectedModel,
                    label: selectedModel,
                  })
                }

                return (
                  <div
                    key={channel.id}
                    className='flex flex-wrap items-center justify-between gap-2 px-3 py-2'
                  >
                    <label className='flex min-w-0 flex-1 cursor-pointer items-center gap-2.5'>
                      <Checkbox
                        checked={isChecked}
                        onCheckedChange={(checked) =>
                          toggleChannel(channel.id, checked === true)
                        }
                      />
                      <div className='min-w-0 flex-1'>
                        <div className='flex items-center gap-1.5'>
                          <span className='truncate text-sm font-medium'>
                            {channel.name}
                          </span>
                          <Badge
                            variant='outline'
                            className='shrink-0 font-mono text-[11px] font-normal'
                          >
                            #{channel.id}
                          </Badge>
                          {channel.status !== 1 ? (
                            <Badge
                              variant='secondary'
                              className='shrink-0 text-[10px]'
                            >
                              {t('Disabled')}
                            </Badge>
                          ) : null}
                        </div>
                        {channel.test_model ? (
                          <p className='text-muted-foreground truncate font-mono text-[11px]'>
                            {channel.test_model}
                          </p>
                        ) : null}
                      </div>
                    </label>

                    {isChecked ? (
                      <div className='w-56 shrink-0'>
                        {channel.models.length > 0 ? (
                          <Select
                            items={modelOptions}
                            value={selectedModel || DEFAULT_MODEL_VALUE}
                            onValueChange={(value) => {
                              if (!value) return
                              updateChannelModel(
                                channel.id,
                                value === DEFAULT_MODEL_VALUE ? '' : value
                              )
                            }}
                          >
                            <SelectTrigger
                              aria-label={t('Model for {{channel}}', {
                                channel: channel.name,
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
                              updateChannelModel(channel.id, event.target.value)
                            }
                            placeholder={defaultModelLabel}
                            className='h-7 text-xs'
                          />
                        )}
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
      description={t(
        'Configure scheduled HTML drawing checks for selected channels. Generated HTML is kept for {{days}} days and deleted automatically afterward.',
        { days: retentionDays }
      )}
      contentClassName='sm:max-w-3xl max-h-[90vh]'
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
