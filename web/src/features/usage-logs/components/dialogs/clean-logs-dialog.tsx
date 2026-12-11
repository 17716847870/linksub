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
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useCallback, useEffect, useId, useMemo, useState } from 'react'
import { useForm } from 'react-hook-form'
import { useTranslation } from 'react-i18next'
import * as z from 'zod'

import { Dialog } from '@/components/dialog'
import { Button } from '@/components/ui/button'
import {
  Form,
  FormControl,
  FormDescription,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from '@/components/ui/form'
import { Input } from '@/components/ui/input'
import { Separator } from '@/components/ui/separator'
import { Switch } from '@/components/ui/switch'
import { getSystemOptions } from '@/features/system-settings/api'
import {
  SettingsSwitchContent,
  SettingsSwitchItem,
} from '@/features/system-settings/components/settings-form-layout'
import { getOptionValue } from '@/features/system-settings/hooks/use-system-options'
import { useUpdateOption } from '@/features/system-settings/hooks/use-update-option'
import { HistoryLogCleanup } from '@/features/system-settings/maintenance/history-log-cleanup'
import { safeNumberFieldProps } from '@/features/system-settings/utils/numeric-field'
import { requireServerSuccess } from '@/lib/server-error-message'

import { useLogsViewScope } from '../usage-logs-provider'

const DEFAULT_AUTO_CLEAN_SETTINGS = {
  'log_setting.auto_clean_enabled': false,
  'log_setting.retention_days': 7,
}

const autoCleanupSchema = z.object({
  auto_clean_enabled: z.boolean(),
  retention_days: z.number().int().min(1),
})

type AutoCleanupFormValues = z.infer<typeof autoCleanupSchema>

/**
 * Root-only cleanup entry point for the Common Logs page. Combines manual
 * throttled log cleanup with automatic retention settings in one dialog.
 */
export function CleanLogsDialog() {
  const { t } = useTranslation()
  const queryClient = useQueryClient()
  const { isRootView } = useLogsViewScope()
  const updateOption = useUpdateOption()
  const autoCleanupTitleId = useId()
  const [open, setOpen] = useState(false)

  const optionsQuery = useQuery({
    queryKey: ['system-options'],
    queryFn: async () => requireServerSuccess(await getSystemOptions()),
    staleTime: 5 * 60 * 1000,
    enabled: isRootView && open,
  })

  const currentSettings = useMemo(
    () => getOptionValue(optionsQuery.data?.data, DEFAULT_AUTO_CLEAN_SETTINGS),
    [optionsQuery.data?.data]
  )

  const formDefaults = useMemo<AutoCleanupFormValues>(
    () => ({
      auto_clean_enabled: currentSettings['log_setting.auto_clean_enabled'],
      retention_days: currentSettings['log_setting.retention_days'],
    }),
    [currentSettings]
  )

  const form = useForm<AutoCleanupFormValues>({
    resolver: zodResolver(autoCleanupSchema),
    defaultValues: formDefaults,
  })

  useEffect(() => {
    if (open && !optionsQuery.isLoading) {
      form.reset(formDefaults)
    }
  }, [open, optionsQuery.isLoading, formDefaults, form])

  const handleCleanupCompleted = useCallback(
    (deletedCount: number) => {
      if (deletedCount > 0) {
        queryClient.invalidateQueries({ queryKey: ['logs'] })
        queryClient.invalidateQueries({ queryKey: ['usage-logs-stats'] })
      }
    },
    [queryClient]
  )

  const handleSaveAutoCleanup = async (values: AutoCleanupFormValues) => {
    const changes = [
      ['log_setting.auto_clean_enabled', values.auto_clean_enabled],
      ['log_setting.retention_days', values.retention_days],
    ] as const
    for (const [key, value] of changes) {
      if (value === currentSettings[key]) continue
      await updateOption.mutateAsync({ key, value })
    }
  }

  if (!isRootView) return null

  return (
    <Dialog
      open={open}
      onOpenChange={setOpen}
      trigger={
        <Button type='button' variant='outline'>
          {t('Clean logs')}
        </Button>
      }
      title={t('Clean history logs')}
      description={t(
        'Clean old log entries or configure automatic log retention. Cleanup runs in throttled batches in the background.'
      )}
      contentClassName='sm:max-w-lg'
    >
      <div className='flex min-w-0 flex-col gap-5'>
        <HistoryLogCleanup
          showHeading={false}
          onCompleted={handleCleanupCompleted}
        />

        <Separator />

        <Form {...form}>
          <form
            noValidate
            onSubmit={form.handleSubmit(handleSaveAutoCleanup)}
            className='flex min-w-0 flex-col gap-4'
            aria-labelledby={autoCleanupTitleId}
          >
            <h4 id={autoCleanupTitleId} className='font-medium'>
              {t('Automatic log cleanup')}
            </h4>
            <FormField
              control={form.control}
              name='auto_clean_enabled'
              render={({ field }) => (
                <SettingsSwitchItem>
                  <SettingsSwitchContent>
                    <FormLabel>
                      {t('Automatically clean expired logs')}
                    </FormLabel>
                    <FormDescription>
                      {t(
                        'Runs hourly in small throttled batches on the master node to remove logs older than the retention period without impacting live traffic.'
                      )}
                    </FormDescription>
                  </SettingsSwitchContent>
                  <FormControl>
                    <Switch
                      checked={field.value}
                      onCheckedChange={field.onChange}
                      disabled={optionsQuery.isLoading}
                    />
                  </FormControl>
                  <FormMessage />
                </SettingsSwitchItem>
              )}
            />
            <FormField
              control={form.control}
              name='retention_days'
              render={({ field }) => (
                <FormItem>
                  <FormLabel>{t('Log retention (days)')}</FormLabel>
                  <FormControl>
                    <Input
                      type='number'
                      min={1}
                      step={1}
                      disabled={optionsQuery.isLoading}
                      {...safeNumberFieldProps(field)}
                    />
                  </FormControl>
                  <FormDescription>
                    {t(
                      'Logs older than this number of days are removed automatically when automatic log cleanup is enabled.'
                    )}
                  </FormDescription>
                  <FormMessage />
                </FormItem>
              )}
            />
            <div className='flex justify-end'>
              <Button
                type='submit'
                disabled={optionsQuery.isLoading || updateOption.isPending}
              >
                {t('Save auto-cleanup settings')}
              </Button>
            </div>
          </form>
        </Form>
      </div>
    </Dialog>
  )
}
