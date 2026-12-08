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
import { Plus } from 'lucide-react'
import { type FormEvent, useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { DateTimePicker } from '@/components/datetime-picker'
import {
  SideDrawerSection,
  SideDrawerSectionHeader,
  sideDrawerContentClassName,
  sideDrawerFooterClassName,
  sideDrawerFormClassName,
  sideDrawerHeaderClassName,
} from '@/components/drawer-layout'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import {
  Sheet,
  SheetClose,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet'
import { Switch } from '@/components/ui/switch'
import { Textarea } from '@/components/ui/textarea'
import { toIntlLocale } from '@/i18n/languages'
import { getCurrencyLabel } from '@/lib/currency'
import { getEditableQuotaStep } from '@/lib/format'
import { handleServerError } from '@/lib/handle-server-error'
import { cn } from '@/lib/utils'

import { createTopUpCampaign, updateTopUpCampaign } from '../api'
import {
  createEmptyRuleDraft,
  ruleToDraft,
  validateCampaignDrafts,
  type CampaignRuleDraft,
} from '../lib/rules'
import { TOPUP_CAMPAIGN_STATUS, type TopUpCampaign } from '../types'
import { CampaignRuleRow } from './campaign-rule-row'

interface CampaignMutateDrawerProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  currentCampaign?: TopUpCampaign | null
  onSaved: () => void
}

function defaultCampaignWindow(): { start: Date; end: Date } {
  const start = new Date()
  start.setSeconds(0, 0)
  const end = new Date(start.getTime() + 7 * 24 * 60 * 60 * 1000)
  return { start, end }
}

export function CampaignMutateDrawer(props: CampaignMutateDrawerProps) {
  const { t, i18n } = useTranslation()
  const locale = toIntlLocale(i18n.resolvedLanguage || i18n.language)
  const isUpdate = Boolean(props.currentCampaign)
  const currencyLabel = getCurrencyLabel()
  const quotaStep = getEditableQuotaStep()

  const [name, setName] = useState('')
  const [description, setDescription] = useState('')
  const [ruleText, setRuleText] = useState('')
  const [startTime, setStartTime] = useState<Date | undefined>(undefined)
  const [endTime, setEndTime] = useState<Date | undefined>(undefined)
  const [showBanner, setShowBanner] = useState(true)
  const [bannerStartTime, setBannerStartTime] = useState<Date | undefined>(
    undefined
  )
  const [enabled, setEnabled] = useState(true)
  const [excludeReferralRebate, setExcludeReferralRebate] = useState(true)
  const [ruleDrafts, setRuleDrafts] = useState<CampaignRuleDraft[]>([])
  const [formError, setFormError] = useState<string | null>(null)
  const [isSubmitting, setIsSubmitting] = useState(false)

  useEffect(() => {
    if (!props.open) {
      setFormError(null)
      return
    }
    if (props.currentCampaign) {
      const current = props.currentCampaign
      setName(current.name)
      setDescription(current.description || '')
      setRuleText(current.rule_text || '')
      setStartTime(new Date(current.start_time * 1000))
      setEndTime(new Date(current.end_time * 1000))
      setShowBanner(current.show_banner !== false)
      setBannerStartTime(
        current.banner_start_time > 0
          ? new Date(current.banner_start_time * 1000)
          : undefined
      )
      setEnabled(current.status === TOPUP_CAMPAIGN_STATUS.ENABLED)
      setExcludeReferralRebate(current.exclude_referral_rebate)
      setRuleDrafts(
        current.rules.length > 0
          ? current.rules.map(ruleToDraft)
          : [createEmptyRuleDraft('exact', 'fixed')]
      )
      setFormError(null)
    } else {
      const defaults = defaultCampaignWindow()
      setName('')
      setDescription('')
      setRuleText('')
      setStartTime(defaults.start)
      setEndTime(defaults.end)
      setShowBanner(true)
      setBannerStartTime(undefined)
      setEnabled(true)
      setExcludeReferralRebate(true)
      setRuleDrafts([createEmptyRuleDraft('exact', 'fixed')])
      setFormError(null)
    }
  }, [props.open, props.currentCampaign])

  const handleApplyDuration = (days: number) => {
    const base = startTime ?? new Date()
    if (!startTime) {
      setStartTime(base)
    }
    setEndTime(new Date(base.getTime() + days * 24 * 60 * 60 * 1000))
    setFormError(null)
  }

  const handleApplyWarmupBeforeStart = (daysBefore: number | null) => {
    if (daysBefore === null) {
      setBannerStartTime(undefined)
      setFormError(null)
      return
    }
    const base = startTime ?? new Date()
    setBannerStartTime(
      new Date(base.getTime() - daysBefore * 24 * 60 * 60 * 1000)
    )
    setFormError(null)
  }

  const isWarmupPresetActive = (daysBefore: number | null): boolean => {
    if (daysBefore === null) {
      return !bannerStartTime
    }
    if (!bannerStartTime || !startTime) {
      return false
    }
    const expectedMs = startTime.getTime() - daysBefore * 24 * 60 * 60 * 1000
    return Math.abs(bannerStartTime.getTime() - expectedMs) < 60_000
  }

  const warmupPresets: Array<{ daysBefore: number | null; label: string }> = [
    { daysBefore: null, label: t('Immediate') },
    { daysBefore: 1, label: t('1 day before') },
    { daysBefore: 3, label: t('3 days before') },
    { daysBefore: 0, label: t('At campaign start') },
  ]

  const handleStartTimeChange = (nextDate: Date | undefined) => {
    if (nextDate && startTime && bannerStartTime) {
      const matchedPreset = warmupPresets.find(
        (preset) =>
          preset.daysBefore !== null && isWarmupPresetActive(preset.daysBefore)
      )
      if (matchedPreset && matchedPreset.daysBefore !== null) {
        setBannerStartTime(
          new Date(
            nextDate.getTime() - matchedPreset.daysBefore * 24 * 60 * 60 * 1000
          )
        )
      }
    }
    setStartTime(nextDate)
    setFormError(null)
  }

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const trimmedName = name.trim()
    if (!trimmedName || [...trimmedName].length > 100) {
      setFormError(
        t('Campaign name length must be between 1 and 100 characters')
      )
      return
    }
    if ([...description.trim()].length > 500) {
      setFormError(t('Campaign description cannot exceed 500 characters'))
      return
    }
    if ([...ruleText.trim()].length > 2000) {
      setFormError(t('Campaign rules cannot exceed 2000 characters'))
      return
    }
    if (!startTime || !endTime) {
      setFormError(t('Campaign start time and end time are required'))
      return
    }
    const startUnix = Math.floor(startTime.getTime() / 1000)
    const endUnix = Math.floor(endTime.getTime() / 1000)
    if (endUnix <= startUnix) {
      setFormError(t('Campaign end time must be after start time'))
      return
    }
    const bannerStartUnix = bannerStartTime
      ? Math.floor(bannerStartTime.getTime() / 1000)
      : 0
    if (showBanner && bannerStartUnix > 0 && bannerStartUnix > startUnix) {
      setFormError(
        t('Banner warmup start time cannot be after campaign start time')
      )
      return
    }

    const validated = validateCampaignDrafts(ruleDrafts, t)
    if (validated.error) {
      setFormError(validated.error)
      return
    }

    setFormError(null)
    setIsSubmitting(true)
    try {
      const payload = {
        name: trimmedName,
        description: description.trim(),
        rule_text: ruleText.trim(),
        status: enabled
          ? TOPUP_CAMPAIGN_STATUS.ENABLED
          : TOPUP_CAMPAIGN_STATUS.DISABLED,
        start_time: startUnix,
        end_time: endUnix,
        show_banner: showBanner,
        banner_start_time: showBanner ? bannerStartUnix : 0,
        exclude_referral_rebate: excludeReferralRebate,
        rules: validated.rules,
      }
      if (isUpdate && props.currentCampaign) {
        await updateTopUpCampaign(props.currentCampaign.id, payload)
        toast.success(t('Campaign updated successfully'))
      } else {
        await createTopUpCampaign(payload)
        toast.success(t('Campaign created successfully'))
      }
      props.onOpenChange(false)
      props.onSaved()
    } catch (error) {
      handleServerError(error)
    } finally {
      setIsSubmitting(false)
    }
  }

  return (
    <Sheet open={props.open} onOpenChange={props.onOpenChange}>
      <SheetContent className={sideDrawerContentClassName('sm:max-w-[680px]')}>
        <SheetHeader className={sideDrawerHeaderClassName()}>
          <SheetTitle>
            {isUpdate ? t('Edit Top-up Campaign') : t('Create Top-up Campaign')}
          </SheetTitle>
          <SheetDescription>
            {t(
              'Configure campaign schedule, exact or range bonus rules, and referral rebate behavior for redemption codes.'
            )}
          </SheetDescription>
        </SheetHeader>

        <form
          id='topup-campaign-form'
          onSubmit={(event) => {
            void handleSubmit(event)
          }}
          className={sideDrawerFormClassName()}
        >
          <fieldset disabled={isSubmitting} className='contents'>
            {formError && (
              <Alert variant='destructive' role='alert'>
                <AlertDescription>{formError}</AlertDescription>
              </Alert>
            )}

            <SideDrawerSection>
              <SideDrawerSectionHeader title={t('Basic Information')} />
              <div className='space-y-2'>
                <Label htmlFor='campaign-name'>{t('Campaign Name')}</Label>
                <Input
                  id='campaign-name'
                  value={name}
                  maxLength={100}
                  placeholder={t('e.g. Double 12 Top-up Campaign')}
                  onChange={(event) => {
                    setName(event.target.value)
                    setFormError(null)
                  }}
                  required
                />
              </div>

              <div className='space-y-2'>
                <Label htmlFor='campaign-description'>
                  {t('Campaign Description')}
                </Label>
                <Textarea
                  id='campaign-description'
                  value={description}
                  maxLength={500}
                  rows={2}
                  placeholder={t(
                    'Optional note shown to users in the wallet during the campaign'
                  )}
                  onChange={(event) => {
                    setDescription(event.target.value)
                    setFormError(null)
                  }}
                />
              </div>

              <div className='space-y-2'>
                <Label htmlFor='campaign-rule-text'>
                  {t('Campaign Rules')}
                </Label>
                <Textarea
                  id='campaign-rule-text'
                  value={ruleText}
                  maxLength={2000}
                  rows={4}
                  placeholder={t(
                    'Optional detailed campaign rules shown to users in the wallet (supports line breaks)'
                  )}
                  onChange={(event) => {
                    setRuleText(event.target.value)
                    setFormError(null)
                  }}
                />
              </div>

              <div className='grid grid-cols-1 gap-4 sm:grid-cols-2'>
                <div className='space-y-2'>
                  <Label>{t('Start Time')}</Label>
                  <DateTimePicker
                    value={startTime}
                    onChange={handleStartTimeChange}
                    placeholder={t('Select start time')}
                  />
                </div>
                <div className='space-y-2'>
                  <Label>{t('End Time')}</Label>
                  <DateTimePicker
                    value={endTime}
                    onChange={(date) => {
                      setEndTime(date)
                      setFormError(null)
                    }}
                    placeholder={t('Select end time')}
                  />
                </div>
              </div>

              <div className='flex flex-wrap gap-2'>
                <Button
                  type='button'
                  variant='outline'
                  size='sm'
                  onClick={() => handleApplyDuration(1)}
                >
                  {t('+1 Day')}
                </Button>
                <Button
                  type='button'
                  variant='outline'
                  size='sm'
                  onClick={() => handleApplyDuration(3)}
                >
                  {t('+3 Days')}
                </Button>
                <Button
                  type='button'
                  variant='outline'
                  size='sm'
                  onClick={() => handleApplyDuration(7)}
                >
                  {t('+7 Days')}
                </Button>
                <Button
                  type='button'
                  variant='outline'
                  size='sm'
                  onClick={() => handleApplyDuration(30)}
                >
                  {t('+30 Days')}
                </Button>
              </div>
            </SideDrawerSection>

            <SideDrawerSection>
              <SideDrawerSectionHeader
                title={t('Bonus Rules')}
                description={t(
                  'Exact amount rules take priority over range rules. Range rules cannot overlap. Redemption amounts that do not match any rule receive normal referral rebates.'
                )}
              />

              <div className='space-y-3'>
                {ruleDrafts.map((draft, index) => (
                  <CampaignRuleRow
                    key={draft.id}
                    index={index}
                    draft={draft}
                    canRemove={ruleDrafts.length > 1}
                    currencyLabel={currencyLabel}
                    quotaStep={quotaStep}
                    locale={locale}
                    disabled={isSubmitting}
                    onChange={(next) => {
                      setRuleDrafts((prev) =>
                        prev.map((item) => (item.id === draft.id ? next : item))
                      )
                      setFormError(null)
                    }}
                    onRemove={() => {
                      setRuleDrafts((prev) =>
                        prev.filter((item) => item.id !== draft.id)
                      )
                      setFormError(null)
                    }}
                  />
                ))}
              </div>

              <div className='flex flex-wrap gap-2'>
                <Button
                  type='button'
                  variant='outline'
                  size='sm'
                  onClick={() => {
                    setRuleDrafts((prev) => [
                      ...prev,
                      createEmptyRuleDraft('exact', 'fixed'),
                    ])
                    setFormError(null)
                  }}
                >
                  <Plus className='mr-1.5 h-3.5 w-3.5' aria-hidden='true' />
                  {t('Add exact rule')}
                </Button>
                <Button
                  type='button'
                  variant='outline'
                  size='sm'
                  onClick={() => {
                    setRuleDrafts((prev) => [
                      ...prev,
                      createEmptyRuleDraft('range', 'percent'),
                    ])
                    setFormError(null)
                  }}
                >
                  <Plus className='mr-1.5 h-3.5 w-3.5' aria-hidden='true' />
                  {t('Add range rule')}
                </Button>
              </div>
            </SideDrawerSection>

            <SideDrawerSection>
              <SideDrawerSectionHeader title={t('Settings')} />
              <div className='space-y-3 rounded-lg border p-3'>
                <div className='flex items-start justify-between gap-4'>
                  <div className='min-w-0 space-y-1'>
                    <Label htmlFor='campaign-show-banner'>
                      {t('Show top announcement banner')}
                    </Label>
                    <p
                      id='campaign-show-banner-desc'
                      className='text-muted-foreground text-xs'
                    >
                      {t(
                        'Show a banner at the top of the console for campaign warmup and while the campaign is active.'
                      )}
                    </p>
                  </div>
                  <Switch
                    id='campaign-show-banner'
                    aria-describedby='campaign-show-banner-desc'
                    checked={showBanner}
                    onCheckedChange={(checked) => {
                      setShowBanner(checked)
                      setFormError(null)
                    }}
                  />
                </div>

                {showBanner && (
                  <div className='space-y-2 border-t pt-3'>
                    <Label>{t('Warmup start time (optional)')}</Label>
                    <div className='flex flex-wrap gap-1.5'>
                      {warmupPresets.map((preset) => {
                        const active = isWarmupPresetActive(preset.daysBefore)
                        return (
                          <Button
                            key={String(preset.daysBefore)}
                            type='button'
                            variant='outline'
                            size='sm'
                            aria-pressed={active}
                            className={cn(
                              active &&
                                'bg-primary text-primary-foreground hover:bg-primary/90 hover:text-primary-foreground'
                            )}
                            onClick={() =>
                              handleApplyWarmupBeforeStart(preset.daysBefore)
                            }
                          >
                            {preset.label}
                          </Button>
                        )
                      })}
                    </div>
                    <DateTimePicker
                      value={bannerStartTime}
                      onChange={(date) => {
                        setBannerStartTime(date)
                        setFormError(null)
                      }}
                      placeholder={t('Show immediately after enabling')}
                    />
                    <p className='text-muted-foreground text-xs'>
                      {t(
                        'Leave empty to show the warmup banner immediately once enabled. Set to campaign start time to only show while active.'
                      )}
                    </p>
                  </div>
                )}
              </div>

              <div className='flex items-start justify-between gap-4 rounded-lg border p-3'>
                <div className='min-w-0 space-y-1'>
                  <Label htmlFor='campaign-exclude-rebate'>
                    {t('Exclude from referral rebates')}
                  </Label>
                  <p
                    id='campaign-exclude-rebate-desc'
                    className='text-muted-foreground text-xs'
                  >
                    {t(
                      'Redemptions that receive a bonus from this campaign will not earn referral rebates for the inviter.'
                    )}
                  </p>
                </div>
                <Switch
                  id='campaign-exclude-rebate'
                  aria-describedby='campaign-exclude-rebate-desc'
                  checked={excludeReferralRebate}
                  onCheckedChange={(checked) => {
                    setExcludeReferralRebate(checked)
                    setFormError(null)
                  }}
                />
              </div>

              <div className='flex items-start justify-between gap-4 rounded-lg border p-3'>
                <div className='min-w-0 space-y-1'>
                  <Label htmlFor='campaign-enabled'>
                    {t('Enable campaign')}
                  </Label>
                  <p
                    id='campaign-enabled-desc'
                    className='text-muted-foreground text-xs'
                  >
                    {t(
                      'Only one enabled campaign can be active or warming up at a time.'
                    )}
                  </p>
                </div>
                <Switch
                  id='campaign-enabled'
                  aria-describedby='campaign-enabled-desc'
                  checked={enabled}
                  onCheckedChange={(checked) => {
                    setEnabled(checked)
                    setFormError(null)
                  }}
                />
              </div>
            </SideDrawerSection>
          </fieldset>
        </form>

        <SheetFooter className={sideDrawerFooterClassName()}>
          <SheetClose render={<Button variant='outline' />}>
            {t('Cancel')}
          </SheetClose>
          <Button
            form='topup-campaign-form'
            type='submit'
            disabled={isSubmitting}
          >
            {isSubmitting ? t('Saving...') : t('Save changes')}
          </Button>
        </SheetFooter>
      </SheetContent>
    </Sheet>
  )
}
