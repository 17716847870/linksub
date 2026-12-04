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
import { useTranslation } from 'react-i18next'
import { z } from 'zod'

import { FieldSet, FieldLegend } from '@/components/ui/field'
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
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select'
import { Switch } from '@/components/ui/switch'

import { FormNavigationGuard } from '../components/form-navigation-guard'
import {
  SettingsForm,
  SettingsFormGrid,
  SettingsSwitchContent,
  SettingsSwitchItem,
} from '../components/settings-form-layout'
import { SettingsPageFormActions } from '../components/settings-page-context'
import { SettingsSection } from '../components/settings-section'
import { useSettingsForm } from '../hooks/use-settings-form'
import type { HealthSettings } from './defaults'
import { useSavePolicy } from './use-save-policy'

export function ChannelHealthSection(props: { defaultValues: HealthSettings }) {
  const { t } = useTranslation()
  const update = useSavePolicy()
  const integer = (maximum: number) =>
    z
      .number({ error: t('Enter a positive integer') })
      .int(t('Enter a positive integer'))
      .min(1, t('Enter a positive integer'))
      .max(maximum, t('Invalid dynamic channel protection limits'))
  const schema = z
    .object({
      monitor_setting: z.object({
        dynamic_channel_protection_enabled: z.boolean(),
        channel_failure_threshold: integer(1000),
        channel_failure_window_seconds: integer(3600),
        channel_failure_min_samples: integer(100000),
        channel_failure_rate_percent: integer(100),
        channel_circuit_base_cooldown_seconds: integer(3600),
        channel_circuit_max_cooldown_seconds: integer(86400),
        auto_test_channel_enabled: z.boolean(),
        auto_test_channel_minutes: integer(10080),
        channel_test_concurrency: integer(32),
        channel_test_mode: z.enum([
          'scheduled_all',
          'auto_ban_only',
          'passive_recovery',
        ]),
      }),
    })
    .superRefine((values, ctx) => {
      if (
        values.monitor_setting.channel_circuit_max_cooldown_seconds <
        values.monitor_setting.channel_circuit_base_cooldown_seconds
      ) {
        ctx.addIssue({
          code: 'custom',
          path: ['monitor_setting', 'channel_circuit_max_cooldown_seconds'],
          message: t(
            'Maximum cooldown must not be shorter than initial cooldown'
          ),
        })
      }
    })
  const { form, handleSubmit, isDirty, isSubmitting } = useSettingsForm<
    z.infer<typeof schema>
  >({
    resolver: zodResolver(schema),
    defaultValues: {
      monitor_setting: {
        dynamic_channel_protection_enabled:
          props.defaultValues[
            'monitor_setting.dynamic_channel_protection_enabled'
          ] ?? true,
        channel_failure_threshold:
          props.defaultValues['monitor_setting.channel_failure_threshold'],
        channel_failure_window_seconds:
          props.defaultValues['monitor_setting.channel_failure_window_seconds'],
        channel_failure_min_samples:
          props.defaultValues['monitor_setting.channel_failure_min_samples'] ??
          20,
        channel_failure_rate_percent:
          props.defaultValues['monitor_setting.channel_failure_rate_percent'] ??
          50,
        channel_circuit_base_cooldown_seconds:
          props.defaultValues[
            'monitor_setting.channel_circuit_base_cooldown_seconds'
          ] ?? 30,
        channel_circuit_max_cooldown_seconds:
          props.defaultValues[
            'monitor_setting.channel_circuit_max_cooldown_seconds'
          ] ?? 600,
        auto_test_channel_enabled:
          props.defaultValues['monitor_setting.auto_test_channel_enabled'],
        auto_test_channel_minutes:
          props.defaultValues['monitor_setting.auto_test_channel_minutes'],
        channel_test_concurrency:
          props.defaultValues['monitor_setting.channel_test_concurrency'],
        channel_test_mode:
          props.defaultValues['monitor_setting.channel_test_mode'],
      },
    },
    onSubmit: async (_values, changes) => {
      await update.mutateAsync(
        Object.fromEntries(
          Object.entries(changes).map(([key, value]) => [key, String(value)])
        )
      )
    },
  })
  const enabled = form.watch(
    'monitor_setting.dynamic_channel_protection_enabled'
  )
  const fields = [
    ['channel_failure_threshold', t('Channel failure threshold'), 1000],
    ['channel_failure_window_seconds', t('Failure window (seconds)'), 3600],
    ['channel_failure_min_samples', t('Minimum health samples'), 100000],
    ['channel_failure_rate_percent', t('Failure rate threshold (%)'), 100],
    [
      'channel_circuit_base_cooldown_seconds',
      t('Initial cooldown (seconds)'),
      3600,
    ],
    [
      'channel_circuit_max_cooldown_seconds',
      t('Maximum cooldown (seconds)'),
      86400,
    ],
  ] as const

  return (
    <SettingsSection title={t('Channel health')}>
      <FormNavigationGuard when={isDirty} />
      <Form {...form}>
        <SettingsForm
          onSubmit={(event) => {
            void handleSubmit(event).catch(() => undefined)
          }}
        >
          <SettingsPageFormActions
            onSave={() => {
              void handleSubmit().catch(() => undefined)
            }}
            isSaving={isSubmitting}
            isSaveDisabled={!isDirty}
          />
          <FormField
            control={form.control}
            name='monitor_setting.dynamic_channel_protection_enabled'
            render={({ field }) => (
              <SettingsSwitchItem>
                <SettingsSwitchContent>
                  <FormLabel>{t('Dynamic channel protection')}</FormLabel>
                  <FormDescription>
                    {t(
                      'Master switch. Protection requires both this switch and the channel switch. Turning either off bypasses dynamic cooldown and recovery limits.'
                    )}
                  </FormDescription>
                </SettingsSwitchContent>
                <FormControl>
                  <Switch
                    checked={field.value}
                    onCheckedChange={field.onChange}
                    disabled={isSubmitting}
                  />
                </FormControl>
              </SettingsSwitchItem>
            )}
          />
          <FieldSet disabled={!enabled || isSubmitting}>
            <FieldLegend className='sr-only'>
              {t('Dynamic protection limits')}
            </FieldLegend>
            <SettingsFormGrid>
              {fields.map(([name, label, maximum]) => (
                <FormField
                  key={name}
                  control={form.control}
                  name={`monitor_setting.${name}`}
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel>{label}</FormLabel>
                      <FormControl>
                        <Input
                          type='number'
                          min={1}
                          max={maximum}
                          step={1}
                          {...field}
                          value={Number.isNaN(field.value) ? '' : field.value}
                          onChange={(event) =>
                            field.onChange(event.target.valueAsNumber)
                          }
                        />
                      </FormControl>
                      <FormMessage />
                    </FormItem>
                  )}
                />
              ))}
            </SettingsFormGrid>
          </FieldSet>
          <p className='text-muted-foreground text-sm'>
            {t(
              'Trip after consecutive failures, or when the minimum sample count, failure count and failure rate are all reached. Client errors and cancellations do not count. Rate limits use Retry-After when available.'
            )}
          </p>
          <p className='text-muted-foreground text-sm'>
            {t(
              'Cooldown increases with repeated failures. Recovery allows one probe at a time and requires two successes, then restores 10% and 50% traffic for 30 seconds each. Manually disabled channels are never restored.'
            )}
          </p>
          <FormField
            control={form.control}
            name='monitor_setting.auto_test_channel_enabled'
            render={({ field }) => (
              <SettingsSwitchItem>
                <SettingsSwitchContent>
                  <FormLabel>{t('Scheduled channel tests')}</FormLabel>
                  <FormDescription>
                    {t(
                      'Scheduled tests report health only. They do not disable channels based on one failure or total response time. Dynamic recovery uses incoming requests after cooldown.'
                    )}
                  </FormDescription>
                </SettingsSwitchContent>
                <FormControl>
                  <Switch
                    checked={field.value}
                    onCheckedChange={field.onChange}
                    disabled={isSubmitting}
                  />
                </FormControl>
              </SettingsSwitchItem>
            )}
          />
          <SettingsFormGrid>
            <FormField
              control={form.control}
              name='monitor_setting.auto_test_channel_minutes'
              render={({ field }) => (
                <FormItem>
                  <FormLabel>{t('Test interval (minutes)')}</FormLabel>
                  <FormControl>
                    <Input
                      type='number'
                      min={1}
                      {...field}
                      value={Number.isNaN(field.value) ? '' : field.value}
                      onChange={(event) =>
                        field.onChange(event.target.valueAsNumber)
                      }
                    />
                  </FormControl>
                  <FormMessage />
                </FormItem>
              )}
            />
            <FormField
              control={form.control}
              name='monitor_setting.channel_test_concurrency'
              render={({ field }) => (
                <FormItem>
                  <FormLabel>{t('Test concurrency')}</FormLabel>
                  <FormControl>
                    <Input
                      type='number'
                      min={1}
                      max={32}
                      {...field}
                      value={Number.isNaN(field.value) ? '' : field.value}
                      onChange={(event) =>
                        field.onChange(event.target.valueAsNumber)
                      }
                    />
                  </FormControl>
                  <FormMessage />
                </FormItem>
              )}
            />
            <FormField
              control={form.control}
              name='monitor_setting.channel_test_mode'
              render={({ field }) => (
                <FormItem>
                  <FormLabel>{t('Channel test mode')}</FormLabel>
                  <FormControl>
                    <NativeSelect {...field}>
                      <NativeSelectOption value='scheduled_all'>
                        {t('Actively check all channels')}
                      </NativeSelectOption>
                      <NativeSelectOption value='auto_ban_only'>
                        {t('Actively check auto-disable-enabled channels')}
                      </NativeSelectOption>
                      <NativeSelectOption value='passive_recovery'>
                        {t('Check channels awaiting recovery only')}
                      </NativeSelectOption>
                    </NativeSelect>
                  </FormControl>
                </FormItem>
              )}
            />
          </SettingsFormGrid>
        </SettingsForm>
      </Form>
    </SettingsSection>
  )
}
