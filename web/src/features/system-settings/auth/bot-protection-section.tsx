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
import { useEffect, useMemo } from 'react'
import { useForm } from 'react-hook-form'
import { useTranslation } from 'react-i18next'
import * as z from 'zod'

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

import {
  SettingsForm,
  SettingsSwitchContent,
  SettingsSwitchItem,
} from '../components/settings-form-layout'
import { SettingsPageFormActions } from '../components/settings-page-context'
import { SettingsSection } from '../components/settings-section'
import { useUpdateOption } from '../hooks/use-update-option'

const botProtectionSchema = z.object({
  TurnstileCheckEnabled: z.boolean(),
  TurnstileSiteKey: z.string().trim().optional(),
  TurnstileSecretKey: z.string().trim().optional(),
  BotProtectionProvider: z.enum(['turnstile', 'aliyun']).optional(),
  AliyunCaptchaRegion: z.enum(['cn', 'sgp']).optional(),
  AliyunCaptchaPrefix: z.string().trim().optional(),
  AliyunCaptchaSceneId: z.string().trim().optional(),
  AliyunCaptchaAccessKeyId: z.string().trim().optional(),
  AliyunCaptchaAccessKeySecret: z.string().trim().optional(),
})
type BotProtectionFormValues = z.infer<typeof botProtectionSchema>

type BotProtectionSectionProps = { defaultValues: BotProtectionFormValues }

export function BotProtectionSection(props: BotProtectionSectionProps) {
  const { t } = useTranslation()
  const updateOption = useUpdateOption()
  const defaults = useMemo(
    () => ({
      BotProtectionProvider: 'turnstile' as const,
      AliyunCaptchaRegion: 'cn' as const,
      AliyunCaptchaPrefix: '',
      AliyunCaptchaSceneId: '',
      AliyunCaptchaAccessKeyId: '',
      AliyunCaptchaAccessKeySecret: '',
      ...props.defaultValues,
    }),
    [props.defaultValues]
  )
  const form = useForm<BotProtectionFormValues>({
    resolver: zodResolver(botProtectionSchema),
    defaultValues: defaults,
  })
  useEffect(() => {
    form.reset(defaults)
  }, [defaults, form])
  const provider = form.watch('BotProtectionProvider') ?? 'turnstile'

  const onSubmit = async (data: BotProtectionFormValues) => {
    const updates = Object.entries(data).filter(([key, value]) => {
      if (
        (key === 'TurnstileSecretKey' ||
          key === 'AliyunCaptchaAccessKeySecret') &&
        !value
      ) {
        return false
      }
      return value !== defaults[key as keyof BotProtectionFormValues]
    })
    const ordered = [
      ...updates.filter(
        ([key, value]) => key === 'TurnstileCheckEnabled' && value === false
      ),
      ...updates.filter(
        ([key]) =>
          key !== 'TurnstileCheckEnabled' && key !== 'BotProtectionProvider'
      ),
      ...updates.filter(([key]) => key === 'BotProtectionProvider'),
      ...updates.filter(
        ([key, value]) => key === 'TurnstileCheckEnabled' && value === true
      ),
    ]
    for (const [key, value] of ordered) {
      await updateOption.mutateAsync({ key, value: value ?? '' })
    }
  }

  const aliyunFields = [
    { name: 'AliyunCaptchaSceneId', label: t('Scene ID') },
    { name: 'AliyunCaptchaPrefix', label: t('Identity prefix') },
    { name: 'AliyunCaptchaAccessKeyId', label: t('AccessKey ID') },
    { name: 'AliyunCaptchaAccessKeySecret', label: t('AccessKey Secret') },
  ] as const

  return (
    <SettingsSection title={t('Bot Protection')}>
      <Form {...form}>
        <SettingsForm
          autoComplete='off'
          onSubmit={(event) => {
            void form
              .handleSubmit(onSubmit)(event)
              .catch(() => undefined)
          }}
        >
          <SettingsPageFormActions
            onSave={() => {
              void form
                .handleSubmit(onSubmit)()
                .catch(() => undefined)
            }}
            isSaving={form.formState.isSubmitting}
          />
          <FormField
            control={form.control}
            name='TurnstileCheckEnabled'
            render={({ field }) => (
              <SettingsSwitchItem>
                <SettingsSwitchContent>
                  <FormLabel>{t('Enable bot protection')}</FormLabel>
                  <FormDescription>
                    {t(
                      'Protect login, registration and verification emails with server-verified challenges.'
                    )}
                  </FormDescription>
                </SettingsSwitchContent>
                <FormControl>
                  <Switch
                    checked={field.value}
                    onCheckedChange={field.onChange}
                  />
                </FormControl>
              </SettingsSwitchItem>
            )}
          />
          <FormField
            control={form.control}
            name='BotProtectionProvider'
            render={({ field }) => (
              <FormItem>
                <FormLabel>{t('Captcha provider')}</FormLabel>
                <FormControl>
                  <NativeSelect {...field} value={field.value ?? 'turnstile'}>
                    <NativeSelectOption value='turnstile'>
                      Cloudflare Turnstile
                    </NativeSelectOption>
                    <NativeSelectOption value='aliyun'>
                      {t('Alibaba Cloud CAPTCHA 2.0')}
                    </NativeSelectOption>
                  </NativeSelect>
                </FormControl>
                <FormMessage />
              </FormItem>
            )}
          />
          {provider === 'aliyun' ? (
            <>
              <FormField
                control={form.control}
                name='AliyunCaptchaRegion'
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>{t('Captcha region')}</FormLabel>
                    <FormControl>
                      <NativeSelect {...field} value={field.value ?? 'cn'}>
                        <NativeSelectOption value='cn'>
                          {t('China mainland')}
                        </NativeSelectOption>
                        <NativeSelectOption value='sgp'>
                          {t('Singapore')}
                        </NativeSelectOption>
                      </NativeSelect>
                    </FormControl>
                    <FormMessage />
                  </FormItem>
                )}
              />
              <p className='text-muted-foreground text-sm'>
                {t(
                  'Use a Web/H5 V3 scene in production mode. Enter its scene ID, instance identity prefix, and RAM user AccessKey credentials. Test mode and fail-open responses are rejected.'
                )}
              </p>
              {aliyunFields.map((item) => (
                <FormField
                  key={item.name}
                  control={form.control}
                  name={item.name}
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel>{item.label}</FormLabel>
                      <FormControl>
                        <Input
                          {...field}
                          value={field.value ?? ''}
                          type={
                            item.name === 'AliyunCaptchaAccessKeySecret'
                              ? 'password'
                              : 'text'
                          }
                          autoComplete={
                            item.name === 'AliyunCaptchaAccessKeySecret'
                              ? 'new-password'
                              : 'off'
                          }
                        />
                      </FormControl>
                      {item.name === 'AliyunCaptchaAccessKeySecret' && (
                        <FormDescription>
                          {t('Leave blank to keep the current secret')}
                        </FormDescription>
                      )}
                      <FormMessage />
                    </FormItem>
                  )}
                />
              ))}
            </>
          ) : (
            <>
              <FormField
                control={form.control}
                name='TurnstileSiteKey'
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>{t('Site Key')}</FormLabel>
                    <FormControl>
                      <Input
                        {...field}
                        value={field.value ?? ''}
                        autoComplete='off'
                      />
                    </FormControl>
                    <FormMessage />
                  </FormItem>
                )}
              />
              <FormField
                control={form.control}
                name='TurnstileSecretKey'
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>{t('Secret Key')}</FormLabel>
                    <FormControl>
                      <Input
                        {...field}
                        value={field.value ?? ''}
                        type='password'
                        autoComplete='new-password'
                      />
                    </FormControl>
                    <FormDescription>
                      {t('Leave blank to keep the current secret')}
                    </FormDescription>
                    <FormMessage />
                  </FormItem>
                )}
              />
            </>
          )}
        </SettingsForm>
      </Form>
    </SettingsSection>
  )
}
