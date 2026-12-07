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
import { useMemo } from 'react'
import { useFieldArray } from 'react-hook-form'
import { useTranslation } from 'react-i18next'

import { EmptyState } from '@/components/empty-state'
import { Button } from '@/components/ui/button'
import {
  ComboboxInput,
  type ComboboxInputOption,
} from '@/components/ui/combobox-input'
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
  parseCustomNavigation,
  type CustomNavigationEntry,
} from '@/features/custom-navigation/lib/config'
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
import { createCustomNavigationSchema } from '../lib/custom-navigation-schema'

export function CustomNavigationSection(props: { value: string }) {
  const { t } = useTranslation()
  const update = useUpdateOption()
  const sidebar = useSidebarData()
  const internalPageOptions = useMemo<ComboboxInputOption[]>(() => {
    const publicPages = [
      { title: t('Home'), url: '/' },
      { title: t('Model Square'), url: '/pricing' },
      { title: t('Rankings'), url: '/rankings' },
      { title: t('About'), url: '/about' },
    ]
    const consolePages = sidebar.navGroups
      .filter((group) => group.id !== 'admin')
      .flatMap((group) =>
        group.items.flatMap((item) =>
          'url' in item &&
          typeof item.url === 'string' &&
          !item.id?.startsWith('custom:')
            ? [{ title: item.title, url: item.url }]
            : []
        )
      )
    return [
      ...new Map(
        [...publicPages, ...consolePages].map((page) => [
          page.url,
          { value: page.url, label: `${page.title} (${page.url})` },
        ])
      ).values(),
    ]
  }, [sidebar.navGroups, t])

  const { form, handleSubmit, handleReset, isDirty, isSubmitting } =
    useSettingsForm<{ entries: CustomNavigationEntry[] }>({
      defaultValues: { entries: parseCustomNavigation(props.value) },
      resolver: zodResolver(createCustomNavigationSchema(t)),
      onSubmit: async (values) => {
        await update.mutateAsync({
          key: 'CustomNavigation',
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
    <SettingsSection title={t('Custom navigation')}>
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
              'Add sidebar navigation items for all signed-in users. External pages open in an embedded frame; internal pages navigate directly within this site. For external pages, only add trusted websites that allow embedding and use HTTPS when this site uses HTTPS.'
            )}
          </p>
          <FieldSet disabled={isSubmitting} className='min-w-0'>
            <FieldLegend className='sr-only'>
              {t('Custom navigation')}
            </FieldLegend>
            {fields.length === 0 && (
              <EmptyState title={t('No custom navigation configured')} />
            )}
            {fields.map((entry, index) => {
              const isInternal = entries[index]?.target === 'internal'
              return (
                <SettingsControlGroup key={entry.formId}>
                  <div className='grid min-w-0 gap-4 md:grid-cols-2'>
                    <FormField
                      control={form.control}
                      name={`entries.${index}.group`}
                      render={({ field }) => (
                        <FormItem>
                          <FormLabel>{t('Navigation group')}</FormLabel>
                          <FormControl>
                            <NativeSelect
                              {...field}
                              value={field.value ?? 'general'}
                            >
                              <NativeSelectOption value='general'>
                                {t('General')}
                              </NativeSelectOption>
                              <NativeSelectOption value='personal'>
                                {t('Personal')}
                              </NativeSelectOption>
                            </NativeSelect>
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
                          <FormLabel>{t('Navigation destination')}</FormLabel>
                          <FormControl>
                            <NativeSelect
                              {...field}
                              value={field.value ?? 'external'}
                              onChange={(event) => {
                                field.onChange(event)
                                form.setValue(`entries.${index}.url`, '', {
                                  shouldDirty: true,
                                })
                                form.clearErrors(`entries.${index}.url`)
                              }}
                            >
                              <NativeSelectOption value='external'>
                                {t('External page (embedded)')}
                              </NativeSelectOption>
                              <NativeSelectOption value='internal'>
                                {t('Internal page (in-site)')}
                              </NativeSelectOption>
                            </NativeSelect>
                          </FormControl>
                          <FormMessage />
                        </FormItem>
                      )}
                    />
                  </div>
                  <div className='grid min-w-0 gap-4 md:grid-cols-2'>
                    <FormField
                      control={form.control}
                      name={`entries.${index}.name`}
                      render={({ field }) => (
                        <FormItem>
                          <FormLabel>{t('Navigation name')}</FormLabel>
                          <FormControl>
                            <Input {...field} maxLength={80} />
                          </FormControl>
                          <FormMessage />
                        </FormItem>
                      )}
                    />
                    <FormField
                      control={form.control}
                      name={`entries.${index}.url`}
                      render={({ field }) => (
                        <FormItem>
                          <FormLabel>
                            {isInternal
                              ? t('Internal page path')
                              : t('Page URL')}
                          </FormLabel>
                          <FormControl>
                            {isInternal ? (
                              <ComboboxInput
                                options={internalPageOptions}
                                value={field.value}
                                onValueChange={field.onChange}
                                allowCustomValue
                                disabled={isSubmitting}
                                placeholder={t(
                                  'Select a page or enter a path, e.g. /pricing'
                                )}
                                emptyText='No matching built-in pages'
                              />
                            ) : (
                              <Input
                                {...field}
                                placeholder='https://example.com'
                                autoCorrect='off'
                                autoCapitalize='none'
                                spellCheck={false}
                              />
                            )}
                          </FormControl>
                          <FormMessage />
                        </FormItem>
                      )}
                    />
                  </div>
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
              )
            })}
            <Button
              type='button'
              variant='outline'
              disabled={fields.length >= 50}
              onClick={() =>
                append({
                  id: nanoid(),
                  name: '',
                  target: 'external',
                  url: '',
                  group: 'general',
                })
              }
            >
              <Plus aria-hidden='true' />
              {t('Add navigation')}
            </Button>
          </FieldSet>
        </SettingsForm>
      </Form>
    </SettingsSection>
  )
}
