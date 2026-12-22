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
import { useQuery, useQueryClient } from '@tanstack/react-query'
import {
  AlertCircle,
  ArrowLeft,
  ChevronDown,
  ChevronRight,
  Copy,
  Download,
  Layers,
  Loader2,
  Plus,
  RotateCcw,
  Settings2,
  Trash2,
} from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import {
  SideDrawerSection,
  sideDrawerContentClassName,
  sideDrawerFooterClassName,
  sideDrawerFormClassName,
  sideDrawerHeaderClassName,
} from '@/components/drawer-layout'
import { MultiSelect, type Option } from '@/components/multi-select'
import { StatusBadge } from '@/components/status-badge'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import {
  Sheet,
  SheetClose,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet'
import { Skeleton } from '@/components/ui/skeleton'
import { Switch } from '@/components/ui/switch'
import { Textarea } from '@/components/ui/textarea'
import {
  ADMIN_PERMISSION_ACTIONS,
  ADMIN_PERMISSION_RESOURCES,
  hasPermission,
} from '@/lib/admin-permissions'
import { formatCurrencyFromUSD, formatQuotaWithCurrency } from '@/lib/currency'
import { handleServerError } from '@/lib/handle-server-error'
import {
  createServerError,
  requireServerSuccess,
} from '@/lib/server-error-message'
import { useAuthStore } from '@/stores/auth-store'

import {
  createChannelGroup,
  fetchModels,
  getAllModels,
  getChannelDefaultBaseURLs,
  getChannelGroup,
  getGroups,
  getTaskPluginOptions,
  updateChannelGroup,
} from '../../api'
import {
  CHANNEL_STATUS,
  CHANNEL_TYPE_TASK_PLUGIN,
  MODEL_FETCHABLE_TYPES,
} from '../../constants'
import {
  channelsQueryKeys,
  formatResponseTime,
  getChannelTypeLabel,
  parseChannelSettings,
  parseGroupsList,
  parseModelsList,
} from '../../lib'
import type { ChannelProviderTarget } from '../../lib/channel-configuration'
import type {
  Channel,
  ChannelGroupItemPayload,
  ChannelGroupShared,
  ChannelSettings,
} from '../../types'
import { ChannelTypeLogo } from '../channel-type-badge'
import { useChannels } from '../channels-provider'
import { ChannelProviderPicker } from './channel-provider-picker'

interface ChannelGroupDrawerProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  mode: 'create' | 'edit'
  tag: string | null
}

interface SubGroupDraft {
  localKey: string
  id?: number
  name: string
  groups: string[]
  key: string
  multiKeyMode: 'random' | 'polling'
  existingMultiKeySize: number
  models: string[]
  fetchedModels: string[]
  modelMapping: string
  priority: string
  weight: string
  testModel: string
  enabled: boolean
  remark: string
  advancedOpen: boolean
  // Read-only runtime info for existing sub-channels
  balance?: number
  usedQuota?: number
  todayUsedQuota?: number
  responseTime?: number
}

interface SharedDraft {
  type: number
  baseUrl: string
  autoBan: boolean
  proxy: string
  httpProtocol: string
  tlsInsecureSkipVerify: boolean
  passThroughBodyEnabled: boolean
  forceFormat: boolean
  headerOverride: string
  paramOverride: string
  statusCodeMapping: string
  openaiOrganization: string
  other: string
  rawOtherSettings: string
  extraSettingFields: Record<string, unknown>
}

let nextDraftCounter = 1
function createLocalDraftKey(): string {
  nextDraftCounter += 1
  return `draft-${nextDraftCounter}`
}

function createEmptySubGroup(defaultGroup = 'default'): SubGroupDraft {
  return {
    localKey: createLocalDraftKey(),
    name: '',
    groups: defaultGroup ? [defaultGroup] : [],
    key: '',
    multiKeyMode: 'random',
    existingMultiKeySize: 0,
    models: [],
    fetchedModels: [],
    modelMapping: '',
    priority: '0',
    weight: '0',
    testModel: '',
    enabled: true,
    remark: '',
    advancedOpen: false,
  }
}

function createDefaultSharedDraft(): SharedDraft {
  return {
    type: 1,
    baseUrl: '',
    autoBan: false,
    proxy: '',
    httpProtocol: 'auto',
    tlsInsecureSkipVerify: false,
    passThroughBodyEnabled: false,
    forceFormat: false,
    headerOverride: '',
    paramOverride: '',
    statusCodeMapping: '',
    openaiOrganization: '',
    other: '',
    rawOtherSettings: '',
    extraSettingFields: {},
  }
}

function channelToSubGroupDraft(ch: Channel): SubGroupDraft {
  return {
    localKey: `channel-${ch.id}`,
    id: ch.id,
    name: ch.name || '',
    groups: parseGroupsList(ch.group || ''),
    key: '',
    multiKeyMode: ch.channel_info?.multi_key_mode || 'random',
    existingMultiKeySize: ch.channel_info?.is_multi_key
      ? ch.channel_info.multi_key_size || 0
      : 0,
    models: parseModelsList(ch.models || ''),
    fetchedModels: [],
    modelMapping: ch.model_mapping || '',
    priority: String(ch.priority ?? 0),
    weight: String(ch.weight ?? 0),
    testModel: ch.test_model || '',
    enabled: ch.status === CHANNEL_STATUS.ENABLED,
    remark: ch.remark || '',
    advancedOpen: Boolean(ch.model_mapping?.trim() || ch.remark?.trim()),
    balance: ch.balance,
    usedQuota: ch.used_quota,
    todayUsedQuota: ch.today_used_quota,
    responseTime: ch.response_time,
  }
}

function sharedToDraft(shared?: ChannelGroupShared): SharedDraft {
  if (!shared) return createDefaultSharedDraft()
  const parsedSettings = parseChannelSettings(shared.setting)
  const extraSettingFields: Record<string, unknown> = {}
  if (shared.setting) {
    try {
      const raw = JSON.parse(shared.setting)
      if (raw && typeof raw === 'object') {
        for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
          if (
            k !== 'proxy' &&
            k !== 'http_protocol' &&
            k !== 'tls_insecure_skip_verify' &&
            k !== 'pass_through_body_enabled' &&
            k !== 'force_format'
          ) {
            extraSettingFields[k] = v
          }
        }
      }
    } catch {
      // Ignore malformed legacy setting strings.
    }
  }
  return {
    type: shared.type || 1,
    baseUrl: shared.base_url || '',
    autoBan: (shared.auto_ban ?? 0) === 1,
    proxy: parsedSettings.proxy || '',
    httpProtocol: parsedSettings.http_protocol || 'auto',
    tlsInsecureSkipVerify: Boolean(parsedSettings.tls_insecure_skip_verify),
    passThroughBodyEnabled: Boolean(parsedSettings.pass_through_body_enabled),
    forceFormat: Boolean(parsedSettings.force_format),
    headerOverride: shared.header_override || '',
    paramOverride: shared.param_override || '',
    statusCodeMapping: shared.status_code_mapping || '',
    openaiOrganization: shared.openai_organization || '',
    other: shared.other || '',
    rawOtherSettings: shared.settings || '',
    extraSettingFields,
  }
}

function countNonEmptyLines(text: string): number {
  return text
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean).length
}

function validateOptionalJson(raw: string): boolean {
  const trimmed = raw.trim()
  if (!trimmed) return true
  try {
    JSON.parse(trimmed)
    return true
  } catch {
    return false
  }
}

export function ChannelGroupDrawer(props: ChannelGroupDrawerProps) {
  const { t } = useTranslation()
  const queryClient = useQueryClient()
  const { enableTagMode, setEnableTagMode } = useChannels()
  const currentUser = useAuthStore((s) => s.auth.user)
  const canEditSensitive = hasPermission(
    currentUser,
    ADMIN_PERMISSION_RESOURCES.CHANNEL,
    ADMIN_PERMISSION_ACTIONS.SENSITIVE_WRITE
  )
  const canBindTaskPlugin = hasPermission(
    currentUser,
    ADMIN_PERMISSION_RESOURCES.TASK_PLUGIN,
    ADMIN_PERMISSION_ACTIONS.BIND
  )

  const isEdit = props.mode === 'edit' && Boolean(props.tag)

  const [tagName, setTagName] = useState('')
  const [shared, setShared] = useState<SharedDraft>(createDefaultSharedDraft)
  const [showProviderPicker, setShowProviderPicker] = useState(false)
  const [sharedAdvancedOpen, setSharedAdvancedOpen] = useState(false)
  const [items, setItems] = useState<SubGroupDraft[]>([createEmptySubGroup()])
  const [removedItems, setRemovedItems] = useState<SubGroupDraft[]>([])
  const [fetchingKey, setFetchingKey] = useState<string | null>(null)
  const [isSubmitting, setIsSubmitting] = useState(false)
  const [baseUrlTouched, setBaseUrlTouched] = useState(false)

  const groupQuery = useQuery({
    queryKey: ['channel-group', isEdit ? props.tag : '__create__'],
    queryFn: async () =>
      requireServerSuccess(
        await getChannelGroup(isEdit ? (props.tag ?? undefined) : undefined)
      ),
    enabled: props.open && isEdit,
  })

  const groupsQuery = useQuery({
    queryKey: ['groups'],
    queryFn: async () => requireServerSuccess(await getGroups()),
    enabled: props.open,
  })

  const allModelsQuery = useQuery({
    queryKey: ['all-models'],
    queryFn: async () => requireServerSuccess(await getAllModels()),
    enabled: props.open,
  })

  const defaultBaseUrlsQuery = useQuery({
    queryKey: ['channel-default-base-urls'],
    queryFn: getChannelDefaultBaseURLs,
    enabled: props.open,
  })

  const taskPluginOptionsQuery = useQuery({
    queryKey: ['task-plugin-options'],
    queryFn: getTaskPluginOptions,
    enabled: props.open && canBindTaskPlugin,
  })

  // Hydrate drawer state when opened or data arrives.
  useEffect(() => {
    if (!props.open) return
    setRemovedItems([])
    setShowProviderPicker(false)

    if (isEdit) {
      const data = groupQuery.data?.data
      if (!data) return
      setTagName(data.tag || props.tag || '')
      const nextShared = sharedToDraft(data.shared)
      setShared(nextShared)
      setSharedAdvancedOpen(
        Boolean(
          nextShared.proxy ||
          nextShared.headerOverride ||
          nextShared.paramOverride ||
          nextShared.statusCodeMapping ||
          nextShared.openaiOrganization ||
          nextShared.other ||
          nextShared.passThroughBodyEnabled ||
          nextShared.forceFormat ||
          nextShared.tlsInsecureSkipVerify ||
          (nextShared.httpProtocol && nextShared.httpProtocol !== 'auto')
        )
      )
      setItems(
        data.items.length > 0
          ? data.items.map(channelToSubGroupDraft)
          : [createEmptySubGroup()]
      )
      setBaseUrlTouched(true)
    } else {
      setTagName('')
      setShared(createDefaultSharedDraft())
      setSharedAdvancedOpen(false)
      setItems([createEmptySubGroup('default')])
      setBaseUrlTouched(false)
    }
  }, [props.open, isEdit, props.tag, groupQuery.data])

  // Auto-fill default base URL in create mode when type changes and user hasn't typed one.
  useEffect(() => {
    if (!props.open || isEdit || baseUrlTouched) return
    const defaultUrl = defaultBaseUrlsQuery.data?.[shared.type]
    if (defaultUrl !== undefined && defaultUrl !== shared.baseUrl) {
      setShared((prev) => ({ ...prev, baseUrl: defaultUrl }))
    }
  }, [
    props.open,
    isEdit,
    baseUrlTouched,
    shared.type,
    shared.baseUrl,
    defaultBaseUrlsQuery.data,
  ])

  const sharedConsistent = groupQuery.data?.data?.shared_consistent ?? true
  const sensitiveLocked = isEdit && !canEditSensitive

  const currentTaskPluginKey =
    typeof shared.extraSettingFields.task_plugin_key === 'string'
      ? shared.extraSettingFields.task_plugin_key
      : ''
  const currentProviderTarget: ChannelProviderTarget =
    shared.type === CHANNEL_TYPE_TASK_PLUGIN && currentTaskPluginKey
      ? { kind: 'plugin', key: currentTaskPluginKey }
      : { kind: 'builtin', type: shared.type }
  const currentPluginOption = useMemo(
    () =>
      (taskPluginOptionsQuery.data ?? []).find(
        (plugin) => plugin.key === currentTaskPluginKey
      ),
    [taskPluginOptionsQuery.data, currentTaskPluginKey]
  )
  const currentProviderLabel =
    shared.type === CHANNEL_TYPE_TASK_PLUGIN && currentTaskPluginKey
      ? currentPluginOption?.name || currentTaskPluginKey
      : t(getChannelTypeLabel(shared.type))

  const handleSelectProvider = (target: ChannelProviderTarget) => {
    if (target.kind === 'plugin') {
      const selectedPlugin = (taskPluginOptionsQuery.data ?? []).find(
        (plugin) => plugin.key === target.key
      )
      setShared((prev) => ({
        ...prev,
        type: CHANNEL_TYPE_TASK_PLUGIN,
        baseUrl:
          !baseUrlTouched && selectedPlugin?.baseUrl
            ? selectedPlugin.baseUrl
            : prev.baseUrl,
        extraSettingFields: {
          ...prev.extraSettingFields,
          task_plugin_key: target.key,
        },
      }))
    } else {
      setShared((prev) => {
        const nextExtra = { ...prev.extraSettingFields }
        delete nextExtra.task_plugin_key
        return {
          ...prev,
          type: target.type,
          extraSettingFields: nextExtra,
        }
      })
    }
    setShowProviderPicker(false)
  }

  const allSystemModels = useMemo(
    () =>
      (allModelsQuery.data?.data ?? [])
        .map((m) => m.id)
        .filter((id): id is string => Boolean(id)),
    [allModelsQuery.data]
  )

  const availableGroupOptions = useMemo<Option[]>(() => {
    const names = new Set<string>(groupsQuery.data?.data ?? [])
    for (const item of items) {
      for (const g of item.groups) names.add(g)
    }
    return [...names]
      .filter(Boolean)
      .sort()
      .map((name) => ({ label: name, value: name }))
  }, [groupsQuery.data, items])

  const updateItem = (
    localKey: string,
    updater: (item: SubGroupDraft) => SubGroupDraft
  ) => {
    setItems((prev) =>
      prev.map((item) => (item.localKey === localKey ? updater(item) : item))
    )
  }

  const handleAddSubGroup = () => {
    setItems((prev) => [...prev, createEmptySubGroup('')])
  }

  const handleDuplicateSubGroup = (source: SubGroupDraft) => {
    const clone: SubGroupDraft = {
      ...source,
      localKey: createLocalDraftKey(),
      id: undefined,
      name: source.name ? `${source.name} (${t('Copy')})` : '',
      key: '',
      existingMultiKeySize: 0,
      balance: undefined,
      usedQuota: undefined,
      todayUsedQuota: undefined,
      responseTime: undefined,
    }
    setItems((prev) => [...prev, clone])
  }

  const handleRemoveSubGroup = (target: SubGroupDraft) => {
    if (items.length <= 1) {
      toast.error(t('At least one group entry is required'))
      return
    }
    setItems((prev) => prev.filter((item) => item.localKey !== target.localKey))
    if (target.id) {
      setRemovedItems((prev) => [...prev, target])
    }
  }

  const handleRestoreRemoved = () => {
    if (removedItems.length === 0) return
    setItems((prev) => [...prev, ...removedItems])
    setRemovedItems([])
  }

  const handleGroupSelectionChange = (
    localKey: string,
    nextGroups: string[]
  ) => {
    updateItem(localKey, (item) => ({ ...item, groups: nextGroups }))
  }

  const handleFetchSubGroupModels = async (item: SubGroupDraft) => {
    const trimmedKey = item.key.trim()
    if (!trimmedKey && !item.id) {
      toast.error(t('Please enter an API key before fetching models'))
      return
    }
    if (!validateOptionalJson(shared.headerOverride)) {
      toast.error(t('Header override must be valid JSON'))
      return
    }
    setFetchingKey(item.localKey)
    try {
      const response = await fetchModels({
        type: shared.type,
        base_url: shared.baseUrl.trim(),
        key: trimmedKey || undefined,
        channel_id: !trimmedKey && item.id ? item.id : undefined,
        proxy: shared.proxy.trim() || undefined,
        header_override: shared.headerOverride.trim() || undefined,
      })
      if (!response.success || !Array.isArray(response.data)) {
        handleServerError(
          createServerError(response, t('Failed to fetch models'))
        )
        return
      }
      const fetched = [
        ...new Set(response.data.map((m) => m.trim()).filter(Boolean)),
      ]
      updateItem(item.localKey, (current) => ({
        ...current,
        fetchedModels: fetched,
        models: current.models.length === 0 ? fetched : current.models,
      }))
      toast.success(
        t('Fetched {{count}} model(s) from upstream', { count: fetched.length })
      )
    } catch (error) {
      handleServerError(error, t('Failed to fetch models'))
    } finally {
      setFetchingKey(null)
    }
  }

  const buildSharedSettingJson = (): string => {
    const payload: Record<string, unknown> = { ...shared.extraSettingFields }
    const settingsObj: ChannelSettings = {
      proxy: shared.proxy.trim(),
      http_protocol:
        shared.httpProtocol && shared.httpProtocol !== 'auto'
          ? shared.httpProtocol
          : undefined,
      tls_insecure_skip_verify: shared.tlsInsecureSkipVerify || undefined,
      pass_through_body_enabled: shared.passThroughBodyEnabled || undefined,
      force_format: shared.forceFormat || undefined,
    }
    for (const [k, v] of Object.entries(settingsObj)) {
      if (v !== undefined && v !== '' && v !== false) {
        payload[k] = v
      } else {
        delete payload[k]
      }
    }
    return Object.keys(payload).length > 0 ? JSON.stringify(payload) : ''
  }

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault()

    const trimmedTag = tagName.trim()
    if (!trimmedTag) {
      toast.error(t('Please enter an upstream group name'))
      return
    }
    if (items.length === 0) {
      toast.error(t('At least one group entry is required'))
      return
    }
    if (!validateOptionalJson(shared.headerOverride)) {
      toast.error(t('Header override must be valid JSON'))
      return
    }
    if (!validateOptionalJson(shared.paramOverride)) {
      toast.error(t('Parameter override must be valid JSON'))
      return
    }
    if (!validateOptionalJson(shared.statusCodeMapping)) {
      toast.error(t('Status code mapping must be valid JSON'))
      return
    }

    const itemPayloads: ChannelGroupItemPayload[] = []
    for (let index = 0; index < items.length; index++) {
      const item = items[index]
      if (item.groups.length === 0) {
        toast.error(
          t('Please select at least one group for entry #{{index}}', {
            index: index + 1,
          })
        )
        return
      }
      if (item.models.length === 0) {
        toast.error(
          t('Please select at least one model for entry #{{index}}', {
            index: index + 1,
          })
        )
        return
      }
      if (!item.id && !item.key.trim()) {
        toast.error(
          t('API key is required for sub-channel #{{index}}', {
            index: index + 1,
          })
        )
        return
      }
      if (!validateOptionalJson(item.modelMapping)) {
        toast.error(
          t('Model mapping must be valid JSON for entry #{{index}}', {
            index: index + 1,
          })
        )
        return
      }

      const parsedPriority = Number.parseInt(item.priority || '0', 10)
      const parsedWeight = Number.parseInt(item.weight || '0', 10)
      itemPayloads.push({
        id: item.id,
        name: item.name.trim(),
        group: item.groups.join(','),
        key: item.key,
        multi_key_mode: item.multiKeyMode,
        models: item.models.join(','),
        model_mapping: item.modelMapping.trim(),
        priority: Number.isNaN(parsedPriority) ? 0 : parsedPriority,
        weight:
          Number.isNaN(parsedWeight) || parsedWeight < 0 ? 0 : parsedWeight,
        test_model: item.testModel.trim(),
        status: item.enabled
          ? CHANNEL_STATUS.ENABLED
          : CHANNEL_STATUS.MANUAL_DISABLED,
        remark: item.remark.trim(),
      })
    }

    const payload = {
      original_tag: isEdit ? (props.tag ?? undefined) : undefined,
      tag: trimmedTag,
      shared: {
        type: shared.type,
        base_url: shared.baseUrl.trim(),
        openai_organization: shared.openaiOrganization.trim(),
        auto_ban: shared.autoBan ? 1 : 0,
        status_code_mapping: shared.statusCodeMapping.trim(),
        param_override: shared.paramOverride.trim(),
        header_override: shared.headerOverride.trim(),
        setting: buildSharedSettingJson(),
        other: shared.other.trim(),
        settings: shared.rawOtherSettings,
      },
      items: itemPayloads,
      delete_ids: isEdit
        ? removedItems
            .map((r) => r.id)
            .filter((id): id is number => typeof id === 'number' && id > 0)
        : undefined,
    }

    setIsSubmitting(true)
    try {
      const response = isEdit
        ? await updateChannelGroup(payload)
        : await createChannelGroup(payload)
      if (!response.success) {
        handleServerError(
          createServerError(response, t('Failed to save multi-group channel'))
        )
        return
      }

      toast.success(
        isEdit
          ? t('Multi-group channel updated')
          : t('Multi-group channel created')
      )

      if (!isEdit && !enableTagMode) {
        localStorage.setItem('enable-tag-mode', 'true')
        setEnableTagMode(true)
      }

      await Promise.all([
        queryClient.invalidateQueries({ queryKey: channelsQueryKeys.all }),
        queryClient.invalidateQueries({ queryKey: ['groups'] }),
        queryClient.invalidateQueries({ queryKey: ['channel-group'] }),
      ])
      props.onOpenChange(false)
    } catch (error) {
      handleServerError(error, t('Failed to save multi-group channel'))
    } finally {
      setIsSubmitting(false)
    }
  }

  let drawerTitle = t('Create Multi-Group Channel')
  if (showProviderPicker) {
    drawerTitle = t('Change provider')
  } else if (isEdit) {
    drawerTitle = t('Manage Multi-Group Channel')
  }

  return (
    <Sheet open={props.open} onOpenChange={props.onOpenChange}>
      <SheetContent
        side='right'
        className={sideDrawerContentClassName('sm:max-w-3xl')}
      >
        <SheetHeader className={sideDrawerHeaderClassName()}>
          <div className='flex items-center gap-2'>
            {showProviderPicker && (
              <Button
                type='button'
                variant='ghost'
                size='icon-sm'
                aria-label={t('Back')}
                onClick={() => setShowProviderPicker(false)}
              >
                <ArrowLeft className='size-4' />
              </Button>
            )}
            <SheetTitle className='flex items-center gap-2'>
              <Layers className='size-4' aria-hidden />
              {drawerTitle}
            </SheetTitle>
          </div>
          <SheetDescription>
            {t(
              'Configure shared upstream connection settings once and manage each group with its own API key, models, mapping, and priority.'
            )}
          </SheetDescription>
        </SheetHeader>

        {groupQuery.isLoading && (
          <div className={sideDrawerFormClassName()}>
            <Skeleton className='h-10 w-full' />
            <Skeleton className='h-28 w-full' />
            <Skeleton className='h-48 w-full' />
          </div>
        )}

        {!groupQuery.isLoading && showProviderPicker && (
          <ChannelProviderPicker
            isCreating={!isEdit}
            plugins={taskPluginOptionsQuery.data ?? []}
            currentProvider={currentProviderTarget}
            canBindPlugin={canBindTaskPlugin}
            loading={taskPluginOptionsQuery.isLoading}
            failed={taskPluginOptionsQuery.isError}
            disabled={isSubmitting || sensitiveLocked}
            onRetry={() => {
              void taskPluginOptionsQuery.refetch()
            }}
            onSelect={handleSelectProvider}
          />
        )}

        {!groupQuery.isLoading && !showProviderPicker && (
          <form
            id='channel-group-form'
            noValidate
            onSubmit={handleSubmit}
            className={sideDrawerFormClassName()}
          >
            {isEdit && !sharedConsistent && (
              <Alert>
                <AlertCircle />
                <AlertDescription>
                  {t(
                    'Existing channels under this tag currently have different types or base URLs. Saving will unify their shared upstream configuration.'
                  )}
                </AlertDescription>
              </Alert>
            )}

            {sensitiveLocked && (
              <Alert>
                <AlertCircle />
                <AlertDescription>
                  {t(
                    'You only have non-sensitive edit permissions. Shared connection settings, API keys, and adding or removing sub-channels are read-only.'
                  )}
                </AlertDescription>
              </Alert>
            )}

            {/* Section 1: Shared Upstream Configuration */}
            <SideDrawerSection>
              <div className='flex items-center justify-between gap-2'>
                <div>
                  <h3 className='text-sm font-semibold'>
                    {t('Shared Upstream Configuration')}
                  </h3>
                  <p className='text-muted-foreground text-xs'>
                    {t(
                      'Changes here apply to every sub-channel under this upstream.'
                    )}
                  </p>
                </div>
              </div>

              <div className='grid grid-cols-1 gap-4 sm:grid-cols-2'>
                <div className='grid gap-1.5'>
                  <Label htmlFor='channel-group-tag'>
                    {t('Upstream Name (Tag)')}
                  </Label>
                  <Input
                    id='channel-group-tag'
                    placeholder={t('e.g. Upstream-A')}
                    value={tagName}
                    onChange={(event) => setTagName(event.target.value)}
                    disabled={isSubmitting}
                  />
                </div>

                <div className='grid gap-1.5'>
                  <Label htmlFor='channel-group-type'>
                    {t('Channel Type')}
                  </Label>
                  <Button
                    id='channel-group-type'
                    type='button'
                    variant='outline'
                    className='h-9 w-full justify-between font-normal'
                    onClick={() => setShowProviderPicker(true)}
                    disabled={isSubmitting || sensitiveLocked}
                  >
                    <span className='flex min-w-0 items-center gap-2 truncate'>
                      <ChannelTypeLogo type={shared.type} size={16} />
                      <span className='truncate'>{currentProviderLabel}</span>
                    </span>
                    <span className='text-muted-foreground flex shrink-0 items-center gap-1 text-xs'>
                      {t('Change')}
                      <ChevronRight className='size-3.5' />
                    </span>
                  </Button>
                </div>
              </div>

              <div className='grid grid-cols-1 gap-4 sm:grid-cols-[1fr_auto] sm:items-end'>
                <div className='grid gap-1.5'>
                  <Label htmlFor='channel-group-base-url'>
                    {t('Base URL')}
                  </Label>
                  <Input
                    id='channel-group-base-url'
                    placeholder='https://api.example.com'
                    value={shared.baseUrl}
                    onChange={(event) => {
                      setBaseUrlTouched(true)
                      setShared((prev) => ({
                        ...prev,
                        baseUrl: event.target.value,
                      }))
                    }}
                    disabled={isSubmitting || sensitiveLocked}
                  />
                </div>

                <div className='flex h-9 items-center gap-2'>
                  <Switch
                    id='channel-group-auto-ban'
                    checked={shared.autoBan}
                    onCheckedChange={(checked) =>
                      setShared((prev) => ({ ...prev, autoBan: checked }))
                    }
                    disabled={isSubmitting}
                  />
                  <Label
                    htmlFor='channel-group-auto-ban'
                    className='cursor-pointer text-xs whitespace-nowrap'
                  >
                    {t('Auto Ban')}
                  </Label>
                </div>
              </div>

              <div>
                <Button
                  type='button'
                  variant='ghost'
                  size='sm'
                  className='text-muted-foreground hover:text-foreground -ml-2 h-8 gap-1.5 px-2 text-xs'
                  onClick={() => setSharedAdvancedOpen((prev) => !prev)}
                >
                  {sharedAdvancedOpen ? (
                    <ChevronDown className='size-3.5' />
                  ) : (
                    <ChevronRight className='size-3.5' />
                  )}
                  <Settings2 className='size-3.5' />
                  {t('Advanced Shared Settings')}
                </Button>

                {sharedAdvancedOpen && (
                  <div className='bg-muted/30 mt-2 space-y-4 rounded-lg border p-3.5'>
                    <div className='grid grid-cols-1 gap-3 sm:grid-cols-2'>
                      <div className='grid gap-1.5'>
                        <Label htmlFor='channel-group-proxy'>
                          {t('Proxy URL')}
                        </Label>
                        <Input
                          id='channel-group-proxy'
                          placeholder='http://127.0.0.1:7890'
                          value={shared.proxy}
                          onChange={(event) =>
                            setShared((prev) => ({
                              ...prev,
                              proxy: event.target.value,
                            }))
                          }
                          disabled={isSubmitting || sensitiveLocked}
                        />
                      </div>

                      <div className='grid gap-1.5'>
                        <Label htmlFor='channel-group-http-protocol'>
                          {t('HTTP Protocol')}
                        </Label>
                        <Select
                          value={shared.httpProtocol || 'auto'}
                          onValueChange={(value) =>
                            setShared((prev) => ({
                              ...prev,
                              httpProtocol: value ?? 'auto',
                            }))
                          }
                          disabled={isSubmitting || sensitiveLocked}
                        >
                          <SelectTrigger id='channel-group-http-protocol'>
                            <SelectValue>
                              {shared.httpProtocol === 'http1'
                                ? 'HTTP/1.1'
                                : t('Auto')}
                            </SelectValue>
                          </SelectTrigger>
                          <SelectContent>
                            <SelectItem value='auto'>{t('Auto')}</SelectItem>
                            <SelectItem value='http1'>HTTP/1.1</SelectItem>
                          </SelectContent>
                        </Select>
                      </div>
                    </div>

                    <div className='grid grid-cols-1 gap-3 sm:grid-cols-2'>
                      <div className='grid gap-1.5'>
                        <Label htmlFor='channel-group-org'>
                          {t('OpenAI Organization')}
                        </Label>
                        <Input
                          id='channel-group-org'
                          placeholder='org-...'
                          value={shared.openaiOrganization}
                          onChange={(event) =>
                            setShared((prev) => ({
                              ...prev,
                              openaiOrganization: event.target.value,
                            }))
                          }
                          disabled={isSubmitting || sensitiveLocked}
                        />
                      </div>
                      <div className='grid gap-1.5'>
                        <Label htmlFor='channel-group-other'>
                          {t('Other Settings')}
                        </Label>
                        <Input
                          id='channel-group-other'
                          placeholder={t('API version, region, or extra value')}
                          value={shared.other}
                          onChange={(event) =>
                            setShared((prev) => ({
                              ...prev,
                              other: event.target.value,
                            }))
                          }
                          disabled={isSubmitting || sensitiveLocked}
                        />
                      </div>
                    </div>

                    <div className='flex flex-wrap gap-4'>
                      <label className='flex items-center gap-2 text-xs'>
                        <Switch
                          size='sm'
                          checked={shared.passThroughBodyEnabled}
                          onCheckedChange={(checked) =>
                            setShared((prev) => ({
                              ...prev,
                              passThroughBodyEnabled: checked,
                            }))
                          }
                          disabled={isSubmitting || sensitiveLocked}
                        />
                        {t('Pass-through Request Body')}
                      </label>
                      <label className='flex items-center gap-2 text-xs'>
                        <Switch
                          size='sm'
                          checked={shared.forceFormat}
                          onCheckedChange={(checked) =>
                            setShared((prev) => ({
                              ...prev,
                              forceFormat: checked,
                            }))
                          }
                          disabled={isSubmitting || sensitiveLocked}
                        />
                        {t('Force Format')}
                      </label>
                      <label className='flex items-center gap-2 text-xs'>
                        <Switch
                          size='sm'
                          checked={shared.tlsInsecureSkipVerify}
                          onCheckedChange={(checked) =>
                            setShared((prev) => ({
                              ...prev,
                              tlsInsecureSkipVerify: checked,
                            }))
                          }
                          disabled={isSubmitting || sensitiveLocked}
                        />
                        {t('Skip TLS Verification')}
                      </label>
                    </div>

                    <div className='grid grid-cols-1 gap-3 sm:grid-cols-2'>
                      <div className='grid gap-1.5'>
                        <Label htmlFor='channel-group-headers'>
                          {t('Header Override (JSON)')}
                        </Label>
                        <Textarea
                          id='channel-group-headers'
                          rows={2}
                          className='font-mono text-xs'
                          placeholder='{"X-Custom": "value"}'
                          value={shared.headerOverride}
                          onChange={(event) =>
                            setShared((prev) => ({
                              ...prev,
                              headerOverride: event.target.value,
                            }))
                          }
                          disabled={isSubmitting || sensitiveLocked}
                        />
                      </div>

                      <div className='grid gap-1.5'>
                        <Label htmlFor='channel-group-params'>
                          {t('Parameter Override (JSON)')}
                        </Label>
                        <Textarea
                          id='channel-group-params'
                          rows={2}
                          className='font-mono text-xs'
                          placeholder='{"temperature": 0.7}'
                          value={shared.paramOverride}
                          onChange={(event) =>
                            setShared((prev) => ({
                              ...prev,
                              paramOverride: event.target.value,
                            }))
                          }
                          disabled={isSubmitting || sensitiveLocked}
                        />
                      </div>
                    </div>

                    <div className='grid gap-1.5'>
                      <Label htmlFor='channel-group-status-mapping'>
                        {t('Status Code Mapping (JSON)')}
                      </Label>
                      <Input
                        id='channel-group-status-mapping'
                        className='font-mono text-xs'
                        placeholder='{"400": "500"}'
                        value={shared.statusCodeMapping}
                        onChange={(event) =>
                          setShared((prev) => ({
                            ...prev,
                            statusCodeMapping: event.target.value,
                          }))
                        }
                        disabled={isSubmitting}
                      />
                    </div>
                  </div>
                )}
              </div>
            </SideDrawerSection>

            {/* Section 2: Sub-Group Entries */}
            <SideDrawerSection>
              <div className='flex flex-wrap items-center justify-between gap-2'>
                <div>
                  <h3 className='text-sm font-semibold'>
                    {t('Group Entries')} ({items.length})
                  </h3>
                  <p className='text-muted-foreground text-xs'>
                    {t(
                      'Each entry runs as an independent sub-channel with its own API key, models, local group, priority, and status.'
                    )}
                  </p>
                </div>
                <Button
                  type='button'
                  variant='outline'
                  size='sm'
                  onClick={handleAddSubGroup}
                  disabled={isSubmitting || sensitiveLocked}
                >
                  <Plus className='size-3.5' />
                  {t('Add Group Entry')}
                </Button>
              </div>

              <div className='space-y-4'>
                {items.map((item, index) => {
                  const keyLineCount = countNonEmptyLines(item.key)
                  const showMultiKeyMode =
                    keyLineCount > 1 ||
                    (keyLineCount === 0 && item.existingMultiKeySize > 1)
                  const modelOptions: Option[] = [
                    ...new Set([
                      ...item.fetchedModels,
                      ...item.models,
                      ...allSystemModels,
                    ]),
                  ].map((modelId) => ({ label: modelId, value: modelId }))
                  const canFetchModels =
                    MODEL_FETCHABLE_TYPES.has(shared.type) &&
                    (Boolean(item.key.trim()) || Boolean(item.id))
                  const isFetchingThis = fetchingKey === item.localKey
                  const namePlaceholder =
                    tagName.trim() && item.groups[0]
                      ? `${tagName.trim()} - ${item.groups[0]}`
                      : t('Auto-generated from upstream and group')

                  return (
                    <div
                      key={item.localKey}
                      className='bg-card space-y-3.5 rounded-lg border p-4'
                    >
                      {/* Entry Header */}
                      <div className='flex flex-wrap items-center justify-between gap-2'>
                        <div className='flex min-w-0 flex-1 items-center gap-2'>
                          <StatusBadge
                            label={item.id ? `#${item.id}` : `#${index + 1}`}
                            variant={item.enabled ? 'info' : 'neutral'}
                            size='sm'
                            copyable={false}
                          />
                          <Input
                            aria-label={t('Sub-channel Name')}
                            placeholder={namePlaceholder}
                            value={item.name}
                            onChange={(event) =>
                              updateItem(item.localKey, (current) => ({
                                ...current,
                                name: event.target.value,
                              }))
                            }
                            disabled={isSubmitting}
                            className='h-8 max-w-xs text-sm'
                          />
                        </div>

                        <div className='flex items-center gap-2'>
                          <label className='flex items-center gap-1.5 text-xs'>
                            <Switch
                              size='sm'
                              checked={item.enabled}
                              onCheckedChange={(checked) =>
                                updateItem(item.localKey, (current) => ({
                                  ...current,
                                  enabled: checked,
                                }))
                              }
                              disabled={isSubmitting}
                            />
                            <span className='text-muted-foreground'>
                              {item.enabled ? t('Enabled') : t('Disabled')}
                            </span>
                          </label>
                          <Button
                            type='button'
                            variant='ghost'
                            size='icon-sm'
                            aria-label={t('Duplicate group entry')}
                            title={t('Duplicate group entry')}
                            onClick={() => handleDuplicateSubGroup(item)}
                            disabled={isSubmitting || sensitiveLocked}
                          >
                            <Copy className='size-3.5' />
                          </Button>
                          <Button
                            type='button'
                            variant='ghost'
                            size='icon-sm'
                            aria-label={t('Remove group entry')}
                            title={t('Remove group entry')}
                            onClick={() => handleRemoveSubGroup(item)}
                            disabled={
                              isSubmitting ||
                              sensitiveLocked ||
                              items.length <= 1
                            }
                            className='text-destructive hover:text-destructive'
                          >
                            <Trash2 className='size-3.5' />
                          </Button>
                        </div>
                      </div>

                      {/* Existing Sub-Channel Runtime Metrics */}
                      {item.id && (
                        <div className='text-muted-foreground bg-muted/30 flex flex-wrap items-center gap-x-4 gap-y-1 rounded-md px-2.5 py-1.5 text-xs tabular-nums'>
                          <span>
                            {t('Balance')}:{' '}
                            {formatCurrencyFromUSD(item.balance ?? 0)}
                          </span>
                          <span>
                            {t('Used')}:{' '}
                            {formatQuotaWithCurrency(item.usedQuota ?? 0)}
                          </span>
                          <span>
                            {t('Today')}:{' '}
                            {formatQuotaWithCurrency(item.todayUsedQuota ?? 0)}
                          </span>
                          <span>
                            {t('Response')}:{' '}
                            {formatResponseTime(item.responseTime ?? 0, t)}
                          </span>
                        </div>
                      )}

                      {/* Local Groups */}
                      <div className='space-y-2'>
                        <Label>{t('Groups')}</Label>
                        <MultiSelect
                          options={availableGroupOptions}
                          selected={item.groups}
                          onChange={(values) =>
                            handleGroupSelectionChange(item.localKey, values)
                          }
                          placeholder={t('Select or enter local group names')}
                          allowCreate
                          disabled={isSubmitting}
                        />
                      </div>

                      {/* API Key */}
                      <div className='space-y-1.5'>
                        <div className='flex items-center justify-between gap-2'>
                          <Label>
                            {t('API Key')}
                            {!item.id && (
                              <span className='text-destructive ml-0.5'>*</span>
                            )}
                          </Label>
                          {item.existingMultiKeySize > 1 && (
                            <StatusBadge
                              label={t('Multi-key ({{count}})', {
                                count: item.existingMultiKeySize,
                              })}
                              variant='blue'
                              size='sm'
                              copyable={false}
                            />
                          )}
                        </div>
                        <Textarea
                          rows={keyLineCount > 1 ? 3 : 2}
                          className='font-mono text-xs'
                          placeholder={
                            item.id
                              ? t(
                                  'Leave blank to keep existing key(s), or enter new key(s) one per line'
                                )
                              : t(
                                  'Enter API key (supports multiple keys, one per line)'
                                )
                          }
                          value={item.key}
                          onChange={(event) =>
                            updateItem(item.localKey, (current) => ({
                              ...current,
                              key: event.target.value,
                            }))
                          }
                          disabled={isSubmitting || sensitiveLocked}
                        />
                        {showMultiKeyMode && (
                          <div className='flex items-center gap-2 pt-0.5'>
                            <Label className='text-muted-foreground text-xs'>
                              {t('Multi-Key Mode')}
                            </Label>
                            <Select
                              value={item.multiKeyMode}
                              onValueChange={(value) =>
                                updateItem(item.localKey, (current) => ({
                                  ...current,
                                  multiKeyMode:
                                    value === 'polling' ? 'polling' : 'random',
                                }))
                              }
                              disabled={isSubmitting || sensitiveLocked}
                            >
                              <SelectTrigger className='h-7 w-36 text-xs'>
                                <SelectValue>
                                  {item.multiKeyMode === 'polling'
                                    ? t('Polling')
                                    : t('Random')}
                                </SelectValue>
                              </SelectTrigger>
                              <SelectContent>
                                <SelectItem value='random'>
                                  {t('Random')}
                                </SelectItem>
                                <SelectItem value='polling'>
                                  {t('Polling')}
                                </SelectItem>
                              </SelectContent>
                            </Select>
                          </div>
                        )}
                      </div>

                      {/* Models + Per-Entry Fetch */}
                      <div className='space-y-1.5'>
                        <div className='flex flex-wrap items-center justify-between gap-2'>
                          <Label>
                            {t('Models')}
                            <span className='text-destructive ml-0.5'>*</span>
                          </Label>
                          <div className='flex items-center gap-1.5'>
                            {MODEL_FETCHABLE_TYPES.has(shared.type) && (
                              <Button
                                type='button'
                                variant='outline'
                                size='sm'
                                className='h-7 gap-1 px-2 text-xs'
                                onClick={() => handleFetchSubGroupModels(item)}
                                disabled={
                                  isSubmitting ||
                                  !canFetchModels ||
                                  isFetchingThis
                                }
                              >
                                {isFetchingThis ? (
                                  <Loader2 className='size-3 animate-spin' />
                                ) : (
                                  <Download className='size-3' />
                                )}
                                {t('Fetch Models')}
                              </Button>
                            )}
                            {item.fetchedModels.length > 0 && (
                              <Button
                                type='button'
                                variant='ghost'
                                size='sm'
                                className='h-7 px-2 text-xs'
                                onClick={() =>
                                  updateItem(item.localKey, (current) => ({
                                    ...current,
                                    models: current.fetchedModels,
                                  }))
                                }
                                disabled={isSubmitting}
                              >
                                {t('Use Fetched ({{count}})', {
                                  count: item.fetchedModels.length,
                                })}
                              </Button>
                            )}
                            {item.models.length > 0 && (
                              <Button
                                type='button'
                                variant='ghost'
                                size='sm'
                                className='text-muted-foreground h-7 px-2 text-xs'
                                onClick={() =>
                                  updateItem(item.localKey, (current) => ({
                                    ...current,
                                    models: [],
                                  }))
                                }
                                disabled={isSubmitting}
                              >
                                {t('Clear')}
                              </Button>
                            )}
                          </div>
                        </div>

                        <MultiSelect
                          options={modelOptions}
                          selected={item.models}
                          onChange={(values) =>
                            updateItem(item.localKey, (current) => ({
                              ...current,
                              models: values,
                            }))
                          }
                          placeholder={t('Select or enter model names')}
                          allowCreate
                          maxVisibleChips={12}
                          disabled={isSubmitting}
                        />
                      </div>

                      {/* Priority / Weight + Optional Mapping / Test Model / Remark */}
                      <div>
                        <Button
                          type='button'
                          variant='ghost'
                          size='sm'
                          className='text-muted-foreground hover:text-foreground -ml-2 h-7 gap-1 px-2 text-xs'
                          onClick={() =>
                            updateItem(item.localKey, (current) => ({
                              ...current,
                              advancedOpen: !current.advancedOpen,
                            }))
                          }
                        >
                          {item.advancedOpen ? (
                            <ChevronDown className='size-3.5' />
                          ) : (
                            <ChevronRight className='size-3.5' />
                          )}
                          {t('Priority, Model Mapping & Details')}
                        </Button>

                        {item.advancedOpen && (
                          <div className='mt-2 space-y-3 rounded-md border p-3'>
                            <div className='grid grid-cols-1 gap-3 sm:grid-cols-3'>
                              <div className='grid gap-1'>
                                <Label className='text-xs'>
                                  {t('Priority')}
                                </Label>
                                <Input
                                  type='number'
                                  value={item.priority}
                                  onChange={(event) =>
                                    updateItem(item.localKey, (current) => ({
                                      ...current,
                                      priority: event.target.value,
                                    }))
                                  }
                                  disabled={isSubmitting}
                                  className='h-8 text-xs tabular-nums'
                                />
                              </div>
                              <div className='grid gap-1'>
                                <Label className='text-xs'>{t('Weight')}</Label>
                                <Input
                                  type='number'
                                  min='0'
                                  value={item.weight}
                                  onChange={(event) =>
                                    updateItem(item.localKey, (current) => ({
                                      ...current,
                                      weight: event.target.value,
                                    }))
                                  }
                                  disabled={isSubmitting}
                                  className='h-8 text-xs tabular-nums'
                                />
                              </div>
                              <div className='grid gap-1'>
                                <Label className='text-xs'>
                                  {t('Test Model')}
                                </Label>
                                <Input
                                  placeholder={t('Optional')}
                                  value={item.testModel}
                                  onChange={(event) =>
                                    updateItem(item.localKey, (current) => ({
                                      ...current,
                                      testModel: event.target.value,
                                    }))
                                  }
                                  disabled={isSubmitting}
                                  className='h-8 text-xs'
                                />
                              </div>
                            </div>

                            <div className='grid gap-1'>
                              <Label className='text-xs'>
                                {t('Model Mapping (JSON)')}
                              </Label>
                              <Textarea
                                rows={2}
                                className='font-mono text-xs'
                                placeholder='{"gpt-4o": "gpt-4o-2024-11-20"}'
                                value={item.modelMapping}
                                onChange={(event) =>
                                  updateItem(item.localKey, (current) => ({
                                    ...current,
                                    modelMapping: event.target.value,
                                  }))
                                }
                                disabled={isSubmitting}
                              />
                            </div>

                            <div className='grid gap-1'>
                              <Label className='text-xs'>{t('Remark')}</Label>
                              <Input
                                placeholder={t('Optional remark')}
                                value={item.remark}
                                onChange={(event) =>
                                  updateItem(item.localKey, (current) => ({
                                    ...current,
                                    remark: event.target.value,
                                  }))
                                }
                                disabled={isSubmitting}
                                className='h-8 text-xs'
                              />
                            </div>
                          </div>
                        )}
                      </div>
                    </div>
                  )
                })}
              </div>

              {removedItems.length > 0 && (
                <div className='bg-destructive/10 text-destructive border-destructive/20 flex items-center justify-between gap-2 rounded-md border px-3 py-2 text-xs'>
                  <span>
                    {t(
                      '{{count}} sub-channel(s) marked for removal when you save.',
                      { count: removedItems.length }
                    )}
                  </span>
                  <Button
                    type='button'
                    variant='ghost'
                    size='sm'
                    className='h-7 gap-1 px-2 text-xs'
                    onClick={handleRestoreRemoved}
                  >
                    <RotateCcw className='size-3' />
                    {t('Undo')}
                  </Button>
                </div>
              )}
            </SideDrawerSection>
          </form>
        )}

        {!showProviderPicker && (
          <SheetFooter className={sideDrawerFooterClassName()}>
            <SheetClose
              render={
                <Button
                  type='button'
                  variant='outline'
                  disabled={isSubmitting}
                />
              }
            >
              {t('Cancel')}
            </SheetClose>
            <Button
              type='submit'
              form='channel-group-form'
              disabled={isSubmitting || groupQuery.isLoading}
            >
              {isSubmitting && <Loader2 className='size-4 animate-spin' />}
              {isEdit
                ? t('Save Multi-Group Channel')
                : t('Create Multi-Group Channel')}
            </Button>
          </SheetFooter>
        )}
      </SheetContent>
    </Sheet>
  )
}
