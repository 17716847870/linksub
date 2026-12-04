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
import i18next from 'i18next'
import type { Resolver } from 'react-hook-form'
import { useTranslation } from 'react-i18next'
import { z } from 'zod'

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

import { FormNavigationGuard } from '../components/form-navigation-guard'
import { SettingsForm } from '../components/settings-form-layout'
import { SettingsPageFormActions } from '../components/settings-page-context'
import { SettingsSection } from '../components/settings-section'
import { useSettingsForm } from '../hooks/use-settings-form'
import { useUpdateOption } from '../hooks/use-update-option'

const invalidRate = {
  error: () =>
    i18next.t(
      'Referral rebate percentage must be an integer between 0 and 100'
    ),
}
const schema = z.object({
  ReferralRebatePercent: z.preprocess(
    (value) => (value === '' ? undefined : value),
    z.coerce
      .number(invalidRate)
      .int(invalidRate)
      .min(0, invalidRate)
      .max(100, invalidRate)
  ),
})
type Values = z.infer<typeof schema>

export function ReferralSettingsSection(props: { percent: number }) {
  const { t } = useTranslation()
  const update = useUpdateOption()
  const { form, handleSubmit, isDirty, isSubmitting } = useSettingsForm<Values>(
    {
      defaultValues: { ReferralRebatePercent: props.percent },
      resolver: zodResolver(schema) as Resolver<Values>,
      onSubmit: async (values) => {
        await update.mutateAsync({
          key: 'ReferralRebatePercent',
          value: values.ReferralRebatePercent,
        })
      },
    }
  )
  return (
    <SettingsSection title={t('Top-up referral rebates')}>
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
            name='ReferralRebatePercent'
            render={({ field }) => (
              <FormItem>
                <FormLabel>{t('Referral rebate percentage')}</FormLabel>
                <FormControl>
                  <Input {...field} type='number' min={0} max={100} step={1} />
                </FormControl>
                <FormDescription>
                  {t(
                    'Percentage of eligible balance increases credited to the inviter, including paid top-ups, redemption codes, and selected administrator adjustments. Set to 0 to disable future rebates.'
                  )}
                </FormDescription>
                <FormMessage />
              </FormItem>
            )}
          />
        </SettingsForm>
      </Form>
    </SettingsSection>
  )
}
