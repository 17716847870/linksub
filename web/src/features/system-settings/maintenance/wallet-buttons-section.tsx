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
import { ArrowDown, ArrowUp, Plus, Trash2 } from 'lucide-react'
import { nanoid } from 'nanoid'
import { useFieldArray } from 'react-hook-form'
import { useTranslation } from 'react-i18next'

import { EmptyState } from '@/components/empty-state'
import { Button } from '@/components/ui/button'
import { FieldSet, FieldLegend } from '@/components/ui/field'
import {
  Form,
  FormControl,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from '@/components/ui/form'
import { Input } from '@/components/ui/input'
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select'
import {
  createWalletButtonsSchema,
  parseWalletButtons,
  type WalletButton,
} from '@/features/wallet/lib/custom-buttons'
import { useSidebarData } from '@/hooks/use-sidebar-data'

import { FormNavigationGuard } from '../components/form-navigation-guard'
import {
  SettingsForm,
  SettingsControlGroup,
} from '../components/settings-form-layout'
import { SettingsPageFormActions } from '../components/settings-page-context'
import { SettingsSection } from '../components/settings-section'
import { useSettingsForm } from '../hooks/use-settings-form'
import { useUpdateOption } from '../hooks/use-update-option'

export function WalletButtonsSection(props: { value: string }) {
  const { t } = useTranslation()
  const update = useUpdateOption()
  const sidebar = useSidebarData()
  const pages = [
    ...new Map(
      sidebar.navGroups
        .filter((group) => group.id !== 'admin')
        .flatMap((group) =>
          group.items.flatMap((item) =>
            'url' in item && typeof item.url === 'string'
              ? [[item.url, { title: item.title, url: item.url }] as const]
              : []
          )
        )
    ).values(),
  ]
  const { form, handleSubmit, handleReset, isDirty, isSubmitting } =
    useSettingsForm<{ entries: WalletButton[] }>({
      defaultValues: { entries: parseWalletButtons(props.value) },
      resolver: zodResolver(createWalletButtonsSchema(t)),
      onSubmit: async (values) => {
        await update.mutateAsync({
          key: 'WalletButtons',
          value: JSON.stringify(values.entries),
        })
      },
    })
  const { fields, append, remove, move } = useFieldArray({
    control: form.control,
    name: 'entries',
    keyName: 'formId',
  })
  const entries = form.watch('entries')

  return (
    <SettingsSection title={t('Wallet buttons')}>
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
            onReset={handleReset}
            isSaving={isSubmitting}
            isSaveDisabled={!isDirty}
          />
          <p className='text-muted-foreground text-sm'>
            {t(
              'Add buttons below the wallet statistics. External links open in a new tab; internal pages open within this site.'
            )}
          </p>
          <FieldSet disabled={isSubmitting} className='min-w-0'>
            <FieldLegend className='sr-only'>{t('Wallet buttons')}</FieldLegend>
            {fields.length === 0 && (
              <EmptyState title={t('No wallet buttons configured')} />
            )}
            {fields.map((entry, index) => (
              <SettingsControlGroup key={entry.formId}>
                <div className='grid min-w-0 gap-4 md:grid-cols-2'>
                  <FormField
                    control={form.control}
                    name={`entries.${index}.name`}
                    render={({ field }) => (
                      <FormItem>
                        <FormLabel>{t('Button text')}</FormLabel>
                        <FormControl>
                          <Input {...field} maxLength={80} />
                        </FormControl>
                        <FormMessage />
                      </FormItem>
                    )}
                  />
                  <FormField
                    control={form.control}
                    name={`entries.${index}.target`}
                    render={({ field }) => (
                      <FormItem>
                        <FormLabel>{t('Button destination')}</FormLabel>
                        <FormControl>
                          <NativeSelect
                            {...field}
                            onChange={(event) => {
                              field.onChange(event)
                              form.setValue(`entries.${index}.url`, '', {
                                shouldDirty: true,
                              })
                            }}
                          >
                            <NativeSelectOption value='external'>
                              {t('External link (new tab)')}
                            </NativeSelectOption>
                            <NativeSelectOption value='internal'>
                              {t('Internal page')}
                            </NativeSelectOption>
                          </NativeSelect>
                        </FormControl>
                        <FormMessage />
                      </FormItem>
                    )}
                  />
                </div>
                <FormField
                  control={form.control}
                  name={`entries.${index}.url`}
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel>
                        {entries[index]?.target === 'internal'
                          ? t('Internal page')
                          : t('Page URL')}
                      </FormLabel>
                      <FormControl>
                        {entries[index]?.target === 'internal' ? (
                          <NativeSelect {...field}>
                            <NativeSelectOption value=''>
                              {t('Choose a page')}
                            </NativeSelectOption>
                            {field.value &&
                              !pages.some(
                                (page) => page.url === field.value
                              ) && (
                                <NativeSelectOption value={field.value}>
                                  {field.value}
                                </NativeSelectOption>
                              )}
                            {pages.map((page) => (
                              <NativeSelectOption
                                key={page.url}
                                value={page.url}
                              >
                                {page.title}
                              </NativeSelectOption>
                            ))}
                          </NativeSelect>
                        ) : (
                          <Input {...field} placeholder='https://example.com' />
                        )}
                      </FormControl>
                      <FormMessage />
                    </FormItem>
                  )}
                />
                <div className='flex flex-wrap justify-end gap-2'>
                  <Button
                    type='button'
                    size='sm'
                    variant='outline'
                    disabled={index === 0}
                    onClick={() => move(index, index - 1)}
                  >
                    <ArrowUp aria-hidden='true' />
                    {t('Move up')}
                  </Button>
                  <Button
                    type='button'
                    size='sm'
                    variant='outline'
                    disabled={index === fields.length - 1}
                    onClick={() => move(index, index + 1)}
                  >
                    <ArrowDown aria-hidden='true' />
                    {t('Move down')}
                  </Button>
                  <Button
                    type='button'
                    size='sm'
                    variant='outline'
                    onClick={() => remove(index)}
                  >
                    <Trash2 aria-hidden='true' />
                    {t('Delete')}
                  </Button>
                </div>
              </SettingsControlGroup>
            ))}
            <Button
              type='button'
              variant='outline'
              disabled={fields.length >= 20}
              onClick={() =>
                append({ id: nanoid(), name: '', target: 'external', url: '' })
              }
            >
              <Plus aria-hidden='true' />
              {t('Add wallet button')}
            </Button>
          </FieldSet>
        </SettingsForm>
      </Form>
    </SettingsSection>
  )
}
