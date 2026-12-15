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
import type {
  ColumnDef,
  PaginationState,
  RowSelectionState,
} from '@tanstack/react-table'
import {
  AlertTriangle,
  Brain,
  CheckCircle2,
  Database,
  Download,
  Eye,
  HardDrive,
  Lock,
  MessageSquareText,
  RefreshCw,
  Search,
  ShieldCheck,
  Trash2,
  UserPlus,
  X,
} from 'lucide-react'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { TimestampCell } from '@/components/activity-time-cell'
import { ConfirmDialog } from '@/components/confirm-dialog'
import {
  DataTablePage,
  DataTableRowActionMenu,
  useDataTable,
} from '@/components/data-table'
import { SectionPageLayout } from '@/components/layout'
import { StatusBadge } from '@/components/status-badge'
import { TableId } from '@/components/table-id'
import { TruncatedText } from '@/components/truncated-text'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import {
  DropdownMenuItem,
  DropdownMenuSeparator,
} from '@/components/ui/dropdown-menu'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { Skeleton } from '@/components/ui/skeleton'
import { toIntlLocale } from '@/i18n/languages'
import { formatNumber } from '@/lib/format'
import { handleServerError } from '@/lib/handle-server-error'
import {
  createServerError,
  requireServerSuccess,
} from '@/lib/server-error-message'
import { cn } from '@/lib/utils'

import {
  chatRecordsQueryKeys,
  deleteChatRecords,
  getChatRecords,
  getChatRecordTargets,
  getChatVaultStatus,
  lockChatVault,
  setChatRecordTarget,
} from './api'
import { ChatRecordDetailDrawer } from './components/chat-record-detail-drawer'
import { ChatVaultGate } from './components/chat-vault-gate'
import { ExportChatRecordsDialog } from './components/export-chat-records-dialog'
import { ManageTargetsDialog } from './components/manage-targets-dialog'
import {
  decryptChatRecordWireItem,
  formatShortFingerprint,
  type LoadedLocalVaultKey,
} from './lib/vault-crypto'
import type {
  ChatRecordDecryptedItem,
  ChatRecordListParams,
  ChatVaultStatus,
} from './types'

const RECLAIMABLE_EMPTY_STORAGE_BYTES = 64 * 1024 * 1024

interface LastExportSnapshot {
  snapshotMaxId: number
  exportedCount: number
  filterSignature: string
}

interface PendingBulkDeleteContext {
  maxId: number
  estimatedCount: number
  fromExport: boolean
  reclaimEmptyOnly: boolean
}

const SOURCE_LABELS: Record<string, string> = {
  all: 'All Sources',
  api: 'API',
  playground: 'Playground',
}

function formatStorageBytes(bytes?: number): string {
  if (!bytes || !Number.isFinite(bytes) || bytes <= 0) {
    return '0 B'
  }
  const units = ['B', 'KB', 'MB', 'GB', 'TB', 'PB']
  let value = bytes
  let unitIndex = 0
  while (value >= 1024 && unitIndex < units.length - 1) {
    value /= 1024
    unitIndex++
  }
  let decimals = 2
  if (unitIndex === 0) {
    decimals = 0
  } else if (value >= 100) {
    decimals = 1
  }
  return `${value.toFixed(decimals)} ${units[unitIndex]}`
}

function isVaultLockedAxiosError(error: unknown): boolean {
  const code = (
    error as { response?: { data?: { code?: string } } } | undefined
  )?.response?.data?.code
  return code === 'CHAT_VAULT_LOCKED' || code === 'CHAT_VAULT_NOT_CONFIGURED'
}

export function ChatRecords() {
  const { t, i18n } = useTranslation()
  const locale = toIntlLocale(i18n.resolvedLanguage || i18n.language)
  const queryClient = useQueryClient()

  // Local private key is kept strictly in React state (RAM only); never persisted to storage.
  const [vaultKey, setVaultKey] = useState<LoadedLocalVaultKey | null>(null)
  const [isLocking, setIsLocking] = useState(false)

  const [pagination, setPagination] = useState<PaginationState>({
    pageIndex: 0,
    pageSize: 20,
  })
  const [selectedUserId, setSelectedUserId] = useState<number>(0)
  const [keywordInput, setKeywordInput] = useState('')
  const [appliedKeyword, setAppliedKeyword] = useState('')
  const [modelInput, setModelInput] = useState('')
  const [appliedModel, setAppliedModel] = useState('')
  const [sourceFilter, setSourceFilter] = useState<string>('all')
  const [rowSelection, setRowSelection] = useState<RowSelectionState>({})

  const [targetsDialogOpen, setTargetsDialogOpen] = useState(false)
  const [detailRecordId, setDetailRecordId] = useState<number | null>(null)
  const [exportDialogOpen, setExportDialogOpen] = useState(false)
  const [exportOverrideIds, setExportOverrideIds] = useState<number[] | null>(
    null
  )
  const [deleteTargetIds, setDeleteTargetIds] = useState<number[] | null>(null)
  const [deleteFilteredOpen, setDeleteFilteredOpen] = useState(false)
  const [deleteSnapshot, setDeleteSnapshot] =
    useState<PendingBulkDeleteContext | null>(null)
  const [deleteSecondConfirmed, setDeleteSecondConfirmed] = useState(false)
  const [deleteIncludeNewer, setDeleteIncludeNewer] = useState(false)
  const [lastExportSnapshot, setLastExportSnapshot] =
    useState<LastExportSnapshot | null>(null)
  const [isDeleting, setIsDeleting] = useState(false)
  const [deleteProgressCount, setDeleteProgressCount] = useState(0)

  const vaultStatusQuery = useQuery({
    queryKey: chatRecordsQueryKeys.vaultStatus(),
    queryFn: async () => requireServerSuccess(await getChatVaultStatus()),
    retry: false,
  })

  const vaultStatus = vaultStatusQuery.data?.data
  const isVaultReady = Boolean(
    vaultStatus?.configured && vaultStatus.unlocked && vaultKey
  )

  const resetLocalVaultState = useCallback(() => {
    setVaultKey(null)
    setDetailRecordId(null)
    setExportDialogOpen(false)
    setTargetsDialogOpen(false)
    setDeleteTargetIds(null)
    setDeleteFilteredOpen(false)
    setDeleteSnapshot(null)
    setDeleteSecondConfirmed(false)
    setDeleteIncludeNewer(false)
    setLastExportSnapshot(null)
    setRowSelection({})
    queryClient.removeQueries({
      queryKey: chatRecordsQueryKeys.all,
      predicate: (q) => q.queryKey[1] !== 'vault-status',
    })
    void queryClient.invalidateQueries({
      queryKey: chatRecordsQueryKeys.vaultStatus(),
    })
  }, [queryClient])

  const queryParams = useMemo<ChatRecordListParams>(
    () => ({
      p: pagination.pageIndex + 1,
      page_size: pagination.pageSize,
      user_id: selectedUserId > 0 ? selectedUserId : undefined,
      model_name: appliedModel.trim() || undefined,
      source: sourceFilter !== 'all' ? sourceFilter : undefined,
      keyword: appliedKeyword.trim() || undefined,
    }),
    [
      pagination.pageIndex,
      pagination.pageSize,
      selectedUserId,
      appliedModel,
      sourceFilter,
      appliedKeyword,
    ]
  )

  const recordsQuery = useQuery({
    queryKey: [
      ...chatRecordsQueryKeys.list(queryParams),
      vaultKey?.fingerprint ?? '',
    ],
    queryFn: async () => {
      const res = requireServerSuccess(await getChatRecords(queryParams))
      if (!vaultKey) {
        return {
          ...res.data,
          items: [] as ChatRecordDecryptedItem[],
        }
      }
      const decryptedItems = await Promise.all(
        res.data.items.map((wire) =>
          decryptChatRecordWireItem(vaultKey.encryptPrivateKey, wire)
        )
      )
      return {
        ...res.data,
        items: decryptedItems,
      }
    },
    enabled: isVaultReady,
    placeholderData: (previousData) => previousData,
    retry: false,
  })

  const targetsQuery = useQuery({
    queryKey: chatRecordsQueryKeys.targets(),
    queryFn: async () => requireServerSuccess(await getChatRecordTargets()),
    enabled: isVaultReady,
    retry: false,
  })

  // If the server vault cookie expires while on the page, snap cleanly back to the lock gate.
  useEffect(() => {
    if (
      isVaultLockedAxiosError(recordsQuery.error) ||
      isVaultLockedAxiosError(targetsQuery.error)
    ) {
      resetLocalVaultState()
    }
  }, [recordsQuery.error, targetsQuery.error, resetLocalVaultState])

  const items = recordsQuery.data?.items ?? []
  const totalCount = recordsQuery.data?.total ?? 0
  const stats = recordsQuery.data?.stats ??
    targetsQuery.data?.data.stats ?? {
      stored_total: 0,
      enabled_user_count: 0,
    }
  const targets = targetsQuery.data?.data.targets ?? []

  const selectedIds = useMemo(
    () =>
      Object.entries(rowSelection)
        .filter(([, selected]) => Boolean(selected))
        .map(([id]) => Number(id))
        .filter((id) => Number.isFinite(id) && id > 0),
    [rowSelection]
  )

  const filterPayload = useMemo(
    () => ({
      user_id: selectedUserId > 0 ? selectedUserId : undefined,
      model_name: appliedModel.trim() || undefined,
      source: sourceFilter !== 'all' ? sourceFilter : undefined,
      keyword: appliedKeyword.trim() || undefined,
    }),
    [selectedUserId, appliedModel, sourceFilter, appliedKeyword]
  )

  const hasActiveFilters = Boolean(
    selectedUserId > 0 ||
    appliedModel.trim() ||
    appliedKeyword.trim() ||
    sourceFilter !== 'all'
  )

  const currentFilterSignature = useMemo(
    () => JSON.stringify(filterPayload),
    [filterPayload]
  )

  const matchingExportSnapshot =
    lastExportSnapshot &&
    lastExportSnapshot.filterSignature === currentFilterSignature &&
    lastExportSnapshot.snapshotMaxId > 0
      ? lastExportSnapshot
      : null

  const openBulkDeleteDialog = (reclaimEmptyOnly = false) => {
    setDeleteSecondConfirmed(false)
    setDeleteIncludeNewer(false)
    if (!reclaimEmptyOnly && matchingExportSnapshot) {
      setDeleteSnapshot({
        maxId: matchingExportSnapshot.snapshotMaxId,
        estimatedCount: matchingExportSnapshot.exportedCount,
        fromExport: true,
        reclaimEmptyOnly: false,
      })
    } else {
      const currentMaxId =
        stats.max_id && stats.max_id > 0 ? stats.max_id : (items[0]?.id ?? 0)
      setDeleteSnapshot({
        maxId: reclaimEmptyOnly ? 0 : currentMaxId,
        estimatedCount: reclaimEmptyOnly ? 0 : totalCount,
        fromExport: false,
        reclaimEmptyOnly,
      })
    }
    setDeleteFilteredOpen(true)
  }

  const refreshAll = async () => {
    await queryClient.invalidateQueries({ queryKey: chatRecordsQueryKeys.all })
  }

  const handleLockVault = async () => {
    setIsLocking(true)
    try {
      await lockChatVault()
      toast.success(t('Chat records vault locked.'))
    } catch (error) {
      handleServerError(error, t('Failed to lock chat records vault'))
    } finally {
      setIsLocking(false)
      resetLocalVaultState()
    }
  }

  const handleApplySearch = () => {
    setAppliedKeyword(keywordInput.trim())
    setAppliedModel(modelInput.trim())
    setPagination((prev) => ({ ...prev, pageIndex: 0 }))
    setRowSelection({})
  }

  const handleResetFilters = () => {
    setSelectedUserId(0)
    setKeywordInput('')
    setAppliedKeyword('')
    setModelInput('')
    setAppliedModel('')
    setSourceFilter('all')
    setPagination((prev) => ({ ...prev, pageIndex: 0 }))
    setRowSelection({})
  }

  const handleDisableTarget = async (userId: number, username: string) => {
    try {
      const res = await setChatRecordTarget(userId, false)
      if (!res.success) {
        throw createServerError(res, t('Failed to update chat recording state'))
      }
      if (selectedUserId === userId) {
        setSelectedUserId(0)
      }
      await refreshAll()
      toast.success(t('Disabled chat recording for {{username}}', { username }))
    } catch (error) {
      if (isVaultLockedAxiosError(error)) {
        resetLocalVaultState()
      }
      handleServerError(error, t('Failed to update chat recording state'))
    }
  }

  const handleConfirmDeleteIds = async () => {
    if (!deleteTargetIds || deleteTargetIds.length === 0) {
      return
    }
    setIsDeleting(true)
    try {
      const res = await deleteChatRecords({ ids: deleteTargetIds })
      if (!res.success) {
        throw createServerError(res, t('Failed to delete chat records'))
      }
      const deleted = res.data?.deleted ?? deleteTargetIds.length
      toast.success(
        t('Deleted {{count}} chat record(s) from the server.', {
          count: deleted,
        })
      )
      if (detailRecordId && deleteTargetIds.includes(detailRecordId)) {
        setDetailRecordId(null)
      }
      setDeleteTargetIds(null)
      setRowSelection({})
      await refreshAll()
    } catch (error) {
      if (isVaultLockedAxiosError(error)) {
        resetLocalVaultState()
      }
      handleServerError(error, t('Failed to delete chat records'))
    } finally {
      setIsDeleting(false)
    }
  }

  const handleConfirmDeleteFiltered = async () => {
    if (!deleteSnapshot || !deleteSecondConfirmed) {
      return
    }
    setIsDeleting(true)
    setDeleteProgressCount(0)
    try {
      let totalDeleted = 0
      let reclaimedByTruncate = false
      const shouldForceFullTruncate =
        !hasActiveFilters &&
        (deleteSnapshot.reclaimEmptyOnly || deleteIncludeNewer)
      const effectiveMaxId = shouldForceFullTruncate ? 0 : deleteSnapshot.maxId

      if (shouldForceFullTruncate) {
        const res = await deleteChatRecords({ delete_all: true })
        if (!res.success) {
          throw createServerError(res, t('Failed to delete chat records'))
        }
        totalDeleted = res.data?.deleted ?? 0
        reclaimedByTruncate = Boolean(res.data?.truncated)
      } else {
        let hasMore = true
        while (hasMore) {
          const res = await deleteChatRecords({
            ...filterPayload,
            delete_all: !hasActiveFilters,
            max_id: effectiveMaxId > 0 ? effectiveMaxId : undefined,
            batch_limit: 20000,
          })
          if (!res.success) {
            throw createServerError(res, t('Failed to delete chat records'))
          }
          const batchDeleted = res.data?.deleted ?? 0
          totalDeleted += batchDeleted
          if (res.data?.truncated) {
            reclaimedByTruncate = true
          }
          setDeleteProgressCount(totalDeleted)
          hasMore = Boolean(res.data?.has_more) && batchDeleted > 0
        }
      }

      if (deleteSnapshot.reclaimEmptyOnly && reclaimedByTruncate) {
        toast.success(t('Reclaimed chat records storage space successfully.'))
      } else {
        toast.success(
          t('Deleted {{count}} chat record(s) from the server.', {
            count: totalDeleted,
          })
        )
      }
      setDetailRecordId(null)
      setDeleteFilteredOpen(false)
      setDeleteSnapshot(null)
      setDeleteSecondConfirmed(false)
      setDeleteIncludeNewer(false)
      setLastExportSnapshot(null)
      setRowSelection({})
      await refreshAll()
    } catch (error) {
      if (isVaultLockedAxiosError(error)) {
        resetLocalVaultState()
      }
      handleServerError(error, t('Failed to delete chat records'))
    } finally {
      setIsDeleting(false)
      setDeleteProgressCount(0)
    }
  }

  const columns = useMemo<ColumnDef<ChatRecordDecryptedItem>[]>(
    () => [
      {
        id: 'select',
        header: ({ table }) => (
          <Checkbox
            checked={table.getIsAllPageRowsSelected()}
            indeterminate={table.getIsSomePageRowsSelected()}
            onCheckedChange={(value) =>
              table.toggleAllPageRowsSelected(!!value)
            }
            aria-label={t('Select all')}
          />
        ),
        cell: ({ row }) => (
          <Checkbox
            checked={row.getIsSelected()}
            onCheckedChange={(value) => row.toggleSelected(!!value)}
            aria-label={t('Select row')}
          />
        ),
        enableSorting: false,
        enableHiding: false,
        enableResizing: false,
        size: 40,
      },
      {
        accessorKey: 'id',
        header: t('ID'),
        meta: { mobileHidden: true },
        cell: ({ row }) => <TableId value={row.original.id} />,
        size: 72,
      },
      {
        accessorKey: 'created_at',
        header: t('Time'),
        cell: ({ row }) => (
          <TimestampCell
            timestamp={row.original.created_at}
            locale={locale}
            justNowLabel={t('Just now')}
          />
        ),
        size: 135,
      },
      {
        accessorKey: 'username',
        header: t('User'),
        meta: { mobileTitle: true },
        cell: ({ row }) => (
          <div className='min-w-0'>
            <div className='truncate font-medium'>
              {row.original.username || `#${row.original.user_id}`}
            </div>
            {row.original.token_name && (
              <div className='text-muted-foreground truncate text-xs'>
                {row.original.token_name}
              </div>
            )}
          </div>
        ),
        size: 140,
      },
      {
        accessorKey: 'model_name',
        header: t('Model'),
        cell: ({ row }) => (
          <div className='flex min-w-0 flex-col gap-1'>
            <TruncatedText
              text={row.original.model_name || '-'}
              className='font-mono text-xs'
              maxWidth='max-w-full'
            />
            <div className='flex items-center gap-1'>
              <StatusBadge
                label={
                  row.original.source === 'playground'
                    ? t('Playground')
                    : t('API')
                }
                variant={
                  row.original.source === 'playground' ? 'warning' : 'blue'
                }
                size='sm'
                copyable={false}
              />
              {row.original.has_reasoning && (
                <Brain
                  className='text-muted-foreground size-3.5 shrink-0'
                  aria-label={t('Includes reasoning')}
                />
              )}
            </div>
          </div>
        ),
        size: 170,
      },
      {
        accessorKey: 'request_preview',
        header: t('User Message'),
        cell: ({ row }) => {
          const preview = row.original.decryption_error
            ? t('[Unable to decrypt]')
            : row.original.request_preview || '-'
          return (
            <button
              type='button'
              onClick={() => setDetailRecordId(row.original.id)}
              className='hover:text-primary block w-full min-w-0 text-left transition-colors'
            >
              <TruncatedText
                text={preview}
                className={cn(
                  'text-sm',
                  row.original.decryption_error && 'text-destructive'
                )}
                maxWidth='max-w-full'
              />
            </button>
          )
        },
        size: 260,
        minSize: 180,
      },
      {
        accessorKey: 'response_preview',
        header: t('AI Response'),
        cell: ({ row }) => {
          const preview = row.original.decryption_error
            ? t('[Unable to decrypt]')
            : row.original.response_preview || '-'
          return (
            <button
              type='button'
              onClick={() => setDetailRecordId(row.original.id)}
              className='hover:text-primary block w-full min-w-0 text-left transition-colors'
            >
              <TruncatedText
                text={preview}
                className={cn(
                  'text-sm',
                  row.original.decryption_error
                    ? 'text-destructive'
                    : 'text-muted-foreground'
                )}
                maxWidth='max-w-full'
              />
            </button>
          )
        },
        size: 280,
        minSize: 180,
      },
      {
        id: 'tokens',
        header: t('Tokens'),
        meta: { mobileHidden: true },
        cell: ({ row }) => (
          <span className='text-muted-foreground font-mono text-xs tabular-nums'>
            {formatNumber(row.original.prompt_tokens, locale)} /{' '}
            {formatNumber(row.original.completion_tokens, locale)}
          </span>
        ),
        size: 115,
      },
      {
        id: 'actions',
        header: () => t('Actions'),
        meta: { pinned: 'right' as const },
        enableSorting: false,
        enableHiding: false,
        cell: ({ row }) => (
          <DataTableRowActionMenu
            primaryAction={{
              icon: Eye,
              label: t('View Conversation'),
              onClick: () => setDetailRecordId(row.original.id),
            }}
          >
            <DropdownMenuItem
              onClick={() => {
                setExportOverrideIds([row.original.id])
                setExportDialogOpen(true)
              }}
            >
              <Download className='mr-2 size-4' />
              {t('Export & Delete')}
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem
              variant='destructive'
              onClick={() => setDeleteTargetIds([row.original.id])}
            >
              <Trash2 className='mr-2 size-4' />
              {t('Delete')}
            </DropdownMenuItem>
          </DataTableRowActionMenu>
        ),
      },
    ],
    [locale, t]
  )

  const { table } = useDataTable({
    data: items,
    columns,
    totalCount,
    pagination,
    onPaginationChange: (updater) => {
      setPagination((prev) =>
        typeof updater === 'function' ? updater(prev) : updater
      )
      setRowSelection({})
    },
    rowSelection,
    onRowSelectionChange: setRowSelection,
    enableRowSelection: true,
    getRowId: (row) => String(row.id),
    manualPagination: true,
    manualFiltering: true,
    manualSorting: true,
  })

  if (vaultStatusQuery.isLoading) {
    return (
      <SectionPageLayout>
        <SectionPageLayout.Title>{t('Chat Records')}</SectionPageLayout.Title>
        <SectionPageLayout.Content>
          <div className='mx-auto max-w-2xl space-y-4 py-6'>
            <Skeleton className='h-48 w-full rounded-xl' />
          </div>
        </SectionPageLayout.Content>
      </SectionPageLayout>
    )
  }

  if (!isVaultReady) {
    const gateStatus: ChatVaultStatus = vaultStatus ?? {
      configured: false,
      fingerprint: '',
      unlocked: false,
      unlock_expires_at: 0,
    }
    return (
      <ChatVaultGate
        status={gateStatus}
        onUnlocked={(loadedKey, nextStatus) => {
          setVaultKey(loadedKey)
          queryClient.setQueryData(chatRecordsQueryKeys.vaultStatus(), {
            success: true,
            message: '',
            data: nextStatus,
          })
          void queryClient.invalidateQueries({
            queryKey: chatRecordsQueryKeys.all,
            predicate: (q) => q.queryKey[1] !== 'vault-status',
          })
        }}
      />
    )
  }

  const bulkDeleteTriggerLabel = (() => {
    if (matchingExportSnapshot) {
      return t('Delete Exported (≤ #{{maxId}})', {
        maxId: formatNumber(matchingExportSnapshot.snapshotMaxId, locale),
      })
    }
    if (hasActiveFilters) {
      return t('Delete Filtered')
    }
    return t('Clear All')
  })()

  const bulkDeleteDialogTitle = (() => {
    if (deleteSnapshot?.reclaimEmptyOnly) {
      return t('Reclaim Chat Records Storage')
    }
    if (deleteSnapshot?.fromExport) {
      return t('Delete Exported Chat Records')
    }
    if (hasActiveFilters) {
      return t('Delete Filtered Chat Records')
    }
    return t('Clear All Chat Records')
  })()

  const bulkDeleteDialogDesc = (() => {
    if (isDeleting && deleteProgressCount > 0) {
      return t(
        'Deleting matching chat records... ({{deleted}} / {{total}} removed)',
        {
          deleted: formatNumber(deleteProgressCount, locale),
          total: formatNumber(
            deleteSnapshot?.estimatedCount ?? totalCount,
            locale
          ),
        }
      )
    }
    if (deleteSnapshot?.reclaimEmptyOnly) {
      return t(
        'There are currently no live chat records, while the table still holds {{storage}} of historical bloat. Reclaiming storage will truncate the table immediately.',
        { storage: formatStorageBytes(storedBytes) }
      )
    }
    return t(
      'Usage logs are not affected. Please review the deletion scope and confirm below.'
    )
  })()

  const bulkDeleteConfirmText = (() => {
    if (deleteSnapshot?.reclaimEmptyOnly) {
      return t('Reclaim Space')
    }
    const forceFull =
      !hasActiveFilters &&
      Boolean(deleteSnapshot?.reclaimEmptyOnly || deleteIncludeNewer)
    if (deleteSnapshot?.maxId && !forceFull) {
      return t('Confirm Delete (≤ #{{maxId}})', {
        maxId: formatNumber(deleteSnapshot.maxId, locale),
      })
    }
    return t('Confirm Delete')
  })()

  const bulkDeleteSecondConfirmLabel = (() => {
    if (deleteSnapshot?.reclaimEmptyOnly) {
      return t('I confirm truncating the empty table now to reclaim disk space')
    }
    if (deleteSnapshot?.fromExport) {
      return t(
        'I confirm deleting the exported records up to ID #{{maxId}} from the server',
        { maxId: formatNumber(deleteSnapshot.maxId, locale) }
      )
    }
    return t(
      'I understand these records have not been exported and confirm permanent deletion'
    )
  })()

  const activeExportIds = exportOverrideIds ?? selectedIds
  const activeExportCount =
    activeExportIds.length > 0 ? activeExportIds.length : totalCount

  let deleteConfirmDesc = ''
  if (deleteTargetIds && deleteTargetIds.length > 0) {
    deleteConfirmDesc = t(
      'Permanently delete {{count}} selected chat record(s) from the server? This does not affect usage logs.',
      { count: deleteTargetIds.length }
    )
  }

  const diskTotalBytes = stats.disk_total_bytes ?? 0
  const diskFreeBytes = stats.disk_free_bytes ?? 0
  const storedBytes = stats.stored_bytes ?? 0
  const diskUsedPercent = Math.min(
    100,
    Math.max(0, stats.disk_used_percent ?? 0)
  )
  let diskBarColor = 'bg-emerald-500'
  let diskTextColor = 'text-foreground'
  if (diskUsedPercent >= 90) {
    diskBarColor = 'bg-destructive'
    diskTextColor = 'text-destructive font-semibold'
  } else if (diskUsedPercent >= 80) {
    diskBarColor = 'bg-amber-500'
    diskTextColor = 'text-amber-600 dark:text-amber-400 font-medium'
  }

  return (
    <>
      <SectionPageLayout fixedContent>
        <SectionPageLayout.Title>{t('Chat Records')}</SectionPageLayout.Title>
        <SectionPageLayout.Actions>
          <div className='flex flex-wrap items-center gap-2'>
            <Button
              type='button'
              variant='outline'
              size='sm'
              disabled={isLocking}
              onClick={() => {
                void handleLockVault()
              }}
            >
              <Lock className='size-4' />
              {t('Lock Vault')}
            </Button>
            <Button
              type='button'
              variant='outline'
              size='sm'
              onClick={() => setTargetsDialogOpen(true)}
            >
              <UserPlus className='size-4' />
              {t('Manage Recorded Users')}
              {stats.enabled_user_count > 0 && (
                <span className='bg-primary/15 text-primary ml-1 rounded-full px-1.5 py-0.5 text-[11px] font-semibold tabular-nums'>
                  {formatNumber(stats.enabled_user_count, locale)}
                </span>
              )}
            </Button>
            <Button
              type='button'
              size='sm'
              disabled={totalCount === 0 && selectedIds.length === 0}
              onClick={() => {
                setExportOverrideIds(null)
                setExportDialogOpen(true)
              }}
            >
              <Download className='size-4' />
              {selectedIds.length > 0
                ? t('Export & Delete ({{count}})', {
                    count: selectedIds.length,
                  })
                : t('Export & Delete')}
            </Button>
          </div>
        </SectionPageLayout.Actions>

        <SectionPageLayout.Content>
          <div className='flex h-full min-h-0 flex-col gap-3'>
            {/* Monitored Users, Storage Usage & E2EE Summary Bar */}
            <div className='bg-card flex flex-col gap-2 rounded-lg border px-3.5 py-2.5'>
              <div className='flex flex-wrap items-center justify-between gap-2.5'>
                <div className='flex min-w-0 flex-wrap items-center gap-2'>
                  <span className='text-muted-foreground text-xs font-medium'>
                    {t('Recorded Users')}:
                  </span>
                  {targets.length === 0 ? (
                    <span className='text-muted-foreground text-xs'>
                      {t(
                        'No users enabled yet. Click "Manage Recorded Users" to choose specific users.'
                      )}
                    </span>
                  ) : (
                    targets.map((target) => {
                      const isActive = selectedUserId === target.user_id
                      return (
                        <div
                          key={target.user_id}
                          className={cn(
                            'inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-xs transition-colors',
                            isActive
                              ? 'border-primary bg-primary/12 text-primary font-medium'
                              : 'bg-muted/40 hover:bg-muted/70'
                          )}
                        >
                          <button
                            type='button'
                            onClick={() => {
                              setSelectedUserId(isActive ? 0 : target.user_id)
                              setPagination((prev) => ({
                                ...prev,
                                pageIndex: 0,
                              }))
                              setRowSelection({})
                            }}
                            className='inline-flex items-center gap-1'
                          >
                            <span>
                              {target.username || `#${target.user_id}`}
                            </span>
                            <span className='text-muted-foreground tabular-nums'>
                              ({formatNumber(target.record_count, locale)})
                            </span>
                          </button>
                          <button
                            type='button'
                            aria-label={t(
                              'Disable chat recording for {{username}}',
                              {
                                username:
                                  target.username || `#${target.user_id}`,
                              }
                            )}
                            onClick={() => {
                              void handleDisableTarget(
                                target.user_id,
                                target.username || `#${target.user_id}`
                              )
                            }}
                            className='text-muted-foreground hover:text-destructive ml-0.5 rounded-full p-0.5 transition-colors'
                          >
                            <X className='size-3' aria-hidden='true' />
                          </button>
                        </div>
                      )
                    })
                  )}
                </div>

                <div className='flex shrink-0 items-center gap-3 text-xs'>
                  {vaultKey && (
                    <span className='inline-flex items-center gap-1 text-emerald-700 dark:text-emerald-400'>
                      <ShieldCheck className='size-3.5' aria-hidden='true' />
                      <span>{t('E2EE Active')}</span>
                      <code className='text-muted-foreground font-mono text-[11px]'>
                        {formatShortFingerprint(vaultKey.fingerprint)}
                      </code>
                    </span>
                  )}
                  <span className='text-muted-foreground tabular-nums'>
                    {t('Stored on server: {{count}}', {
                      count: formatNumber(stats.stored_total, locale),
                    })}
                  </span>
                </div>
              </div>

              <div className='border-border/60 flex flex-wrap items-center justify-between gap-3 border-t pt-2 text-xs'>
                <div className='flex flex-wrap items-center gap-4'>
                  <span className='inline-flex items-center gap-1.5 tabular-nums'>
                    <Database
                      className='text-muted-foreground size-3.5 shrink-0'
                      aria-hidden='true'
                    />
                    <span className='text-muted-foreground'>
                      {t('Chat records storage')}:
                    </span>
                    <span className='font-medium'>
                      {formatStorageBytes(storedBytes)}
                    </span>
                  </span>

                  {diskTotalBytes > 0 && (
                    <span className='inline-flex items-center gap-1.5 tabular-nums'>
                      <HardDrive
                        className='text-muted-foreground size-3.5 shrink-0'
                        aria-hidden='true'
                      />
                      <span className='text-muted-foreground'>
                        {t('Server disk free')}:
                      </span>
                      <span className={diskTextColor}>
                        {formatStorageBytes(diskFreeBytes)}
                      </span>
                      <span className='text-muted-foreground'>
                        / {formatStorageBytes(diskTotalBytes)} (
                        {t('{{percent}}% used', {
                          percent: diskUsedPercent.toFixed(1),
                        })}
                        )
                      </span>
                    </span>
                  )}
                </div>

                {diskTotalBytes > 0 && (
                  <div
                    className='bg-muted h-1.5 w-32 shrink-0 overflow-hidden rounded-full'
                    role='progressbar'
                    aria-label={t('Server disk usage')}
                    aria-valuenow={Math.round(diskUsedPercent)}
                    aria-valuemin={0}
                    aria-valuemax={100}
                  >
                    <div
                      className={cn(
                        'h-full rounded-full transition-all',
                        diskBarColor
                      )}
                      style={{ width: `${diskUsedPercent}%` }}
                    />
                  </div>
                )}
              </div>
            </div>

            <div className='min-h-0 flex-1'>
              <DataTablePage
                table={table}
                columns={columns}
                isLoading={recordsQuery.isLoading}
                isFetching={recordsQuery.isFetching}
                emptyIcon={<MessageSquareText className='size-6' />}
                emptyTitle={t('No Chat Records')}
                emptyDescription={t(
                  'Conversations will appear here after you enable chat recording for specific users and they send AI requests.'
                )}
                skeletonKeyPrefix='chat-records-skeleton'
                toolbar={
                  <div className='flex flex-wrap items-center justify-between gap-2'>
                    <form
                      className='flex flex-wrap items-center gap-2'
                      onSubmit={(event) => {
                        event.preventDefault()
                        handleApplySearch()
                      }}
                    >
                      <div className='relative'>
                        <Search
                          className='text-muted-foreground pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2'
                          aria-hidden='true'
                        />
                        <Input
                          value={keywordInput}
                          onChange={(event) =>
                            setKeywordInput(event.target.value)
                          }
                          placeholder={t(
                            'Search user, model, token, or request ID...'
                          )}
                          className='h-8 w-64 pl-8 text-sm'
                        />
                      </div>
                      <Input
                        value={modelInput}
                        onChange={(event) => setModelInput(event.target.value)}
                        placeholder={t('Filter by model...')}
                        className='h-8 w-40 text-sm'
                      />
                      <Select
                        value={sourceFilter}
                        onValueChange={(value) => {
                          setSourceFilter(value || 'all')
                          setPagination((prev) => ({ ...prev, pageIndex: 0 }))
                          setRowSelection({})
                        }}
                      >
                        <SelectTrigger className='h-8 w-32 text-sm'>
                          <SelectValue>
                            {t(SOURCE_LABELS[sourceFilter] ?? 'All Sources')}
                          </SelectValue>
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value='all'>
                            {t('All Sources')}
                          </SelectItem>
                          <SelectItem value='api'>{t('API')}</SelectItem>
                          <SelectItem value='playground'>
                            {t('Playground')}
                          </SelectItem>
                        </SelectContent>
                      </Select>
                      <Button type='submit' variant='secondary' size='sm'>
                        {t('Search')}
                      </Button>
                      {hasActiveFilters && (
                        <Button
                          type='button'
                          variant='ghost'
                          size='sm'
                          onClick={handleResetFilters}
                        >
                          {t('Reset')}
                        </Button>
                      )}
                    </form>

                    <div className='flex items-center gap-1.5'>
                      {selectedIds.length > 0 && (
                        <Button
                          type='button'
                          variant='destructive'
                          size='sm'
                          onClick={() => setDeleteTargetIds(selectedIds)}
                        >
                          <Trash2 className='size-3.5' />
                          {t('Delete Selected ({{count}})', {
                            count: selectedIds.length,
                          })}
                        </Button>
                      )}
                      {selectedIds.length === 0 && totalCount > 0 && (
                        <Button
                          type='button'
                          variant='outline'
                          size='sm'
                          className='text-destructive hover:text-destructive'
                          onClick={() => openBulkDeleteDialog(false)}
                        >
                          <Trash2 className='size-3.5' />
                          {bulkDeleteTriggerLabel}
                        </Button>
                      )}
                      {selectedIds.length === 0 &&
                        !hasActiveFilters &&
                        totalCount === 0 &&
                        storedBytes >= RECLAIMABLE_EMPTY_STORAGE_BYTES && (
                          <Button
                            type='button'
                            variant='outline'
                            size='sm'
                            className='text-destructive hover:text-destructive'
                            onClick={() => openBulkDeleteDialog(true)}
                          >
                            <Trash2 className='size-3.5' />
                            {t('Reclaim Space')}
                          </Button>
                        )}
                      <Button
                        type='button'
                        variant='ghost'
                        size='icon'
                        className='text-muted-foreground hover:text-foreground size-8'
                        aria-label={t('Refresh')}
                        aria-busy={recordsQuery.isFetching}
                        onClick={() => {
                          void refreshAll()
                        }}
                      >
                        <RefreshCw
                          aria-hidden='true'
                          className={cn(
                            'size-4',
                            recordsQuery.isFetching && 'animate-spin'
                          )}
                        />
                      </Button>
                    </div>
                  </div>
                }
              />
            </div>
          </div>
        </SectionPageLayout.Content>
      </SectionPageLayout>

      <ManageTargetsDialog
        open={targetsDialogOpen}
        onOpenChange={setTargetsDialogOpen}
        targets={targets}
      />

      <ChatRecordDetailDrawer
        recordId={detailRecordId}
        vaultKey={vaultKey}
        open={detailRecordId !== null}
        onOpenChange={(open) => {
          if (!open) {
            setDetailRecordId(null)
          }
        }}
        onRequestExport={(id) => {
          setExportOverrideIds([id])
          setExportDialogOpen(true)
        }}
        onRequestDelete={(id) => setDeleteTargetIds([id])}
      />

      <ExportChatRecordsDialog
        open={exportDialogOpen}
        onOpenChange={(open) => {
          setExportDialogOpen(open)
          if (!open) {
            setExportOverrideIds(null)
          }
        }}
        expectedFingerprint={vaultStatus?.fingerprint ?? ''}
        selectedIds={activeExportIds}
        filterPayload={filterPayload}
        totalFiltered={activeExportCount}
        onVaultLocked={resetLocalVaultState}
        onCompleted={(result) => {
          if (result.deletedCount > 0) {
            if (
              detailRecordId &&
              (activeExportIds.length === 0 ||
                activeExportIds.includes(detailRecordId))
            ) {
              setDetailRecordId(null)
            }
            setRowSelection({})
            setLastExportSnapshot(null)
          } else if (
            !result.cancelled &&
            !result.deleteAfterExport &&
            activeExportIds.length === 0 &&
            result.snapshotMaxId > 0 &&
            result.exportedCount > 0
          ) {
            setLastExportSnapshot({
              snapshotMaxId: result.snapshotMaxId,
              exportedCount: result.exportedCount,
              filterSignature: currentFilterSignature,
            })
          }
          void refreshAll()
        }}
      />

      <ConfirmDialog
        open={Boolean(deleteTargetIds && deleteTargetIds.length > 0)}
        onOpenChange={(open) => {
          if (!open && !isDeleting) {
            setDeleteTargetIds(null)
          }
        }}
        title={t('Delete Chat Records')}
        desc={deleteConfirmDesc}
        confirmText={t('Delete')}
        destructive
        isLoading={isDeleting}
        handleConfirm={() => {
          void handleConfirmDeleteIds()
        }}
      />

      <ConfirmDialog
        open={deleteFilteredOpen}
        onOpenChange={(open) => {
          if (!isDeleting) {
            setDeleteFilteredOpen(open)
            if (!open) {
              setDeleteSnapshot(null)
              setDeleteSecondConfirmed(false)
              setDeleteIncludeNewer(false)
            }
          }
        }}
        title={bulkDeleteDialogTitle}
        desc={bulkDeleteDialogDesc}
        confirmText={bulkDeleteConfirmText}
        destructive
        disabled={!deleteSecondConfirmed}
        isLoading={isDeleting}
        handleConfirm={() => {
          void handleConfirmDeleteFiltered()
        }}
      >
        {deleteSnapshot && (
          <div className='space-y-3 py-1'>
            {deleteSnapshot.fromExport && (
              <Alert>
                <CheckCircle2 className='size-4 text-emerald-600 dark:text-emerald-400' />
                <AlertDescription className='space-y-1 text-xs'>
                  <p className='font-medium'>
                    {t(
                      'Locked to your latest completed export snapshot (ID ≤ #{{maxId}}, {{count}} record(s)).',
                      {
                        maxId: formatNumber(deleteSnapshot.maxId, locale),
                        count: formatNumber(
                          deleteSnapshot.estimatedCount,
                          locale
                        ),
                      }
                    )}
                  </p>
                  <p className='text-muted-foreground'>
                    {t(
                      'Records created after this export snapshot will stay safely on the server.'
                    )}
                  </p>
                </AlertDescription>
              </Alert>
            )}
            {!deleteSnapshot.fromExport && !deleteSnapshot.reclaimEmptyOnly && (
              <Alert variant='destructive'>
                <AlertTriangle className='size-4' />
                <AlertDescription className='space-y-1.5 text-xs'>
                  <p className='font-medium'>
                    {t(
                      'You have not exported these chat records yet. Deleting them permanently cannot be undone!'
                    )}
                  </p>
                  <ul className='list-disc space-y-1 pl-4'>
                    <li>
                      {deleteSnapshot.maxId > 0
                        ? t(
                            'Snapshot scope: {{count}} matching record(s) up to ID #{{maxId}} (newer incoming records are preserved).',
                            {
                              count: formatNumber(
                                deleteSnapshot.estimatedCount,
                                locale
                              ),
                              maxId: formatNumber(deleteSnapshot.maxId, locale),
                            }
                          )
                        : t('Snapshot scope: {{count}} matching record(s).', {
                            count: formatNumber(
                              deleteSnapshot.estimatedCount,
                              locale
                            ),
                          })}
                    </li>
                    {stats.enabled_user_count > 0 && (
                      <li>
                        {t(
                          '{{count}} user(s) currently have chat recording enabled and new conversations may still be arriving.',
                          {
                            count: formatNumber(
                              stats.enabled_user_count,
                              locale
                            ),
                          }
                        )}
                      </li>
                    )}
                    {storedBytes > 0 && (
                      <li>
                        {t('Current table storage usage: {{storage}}.', {
                          storage: formatStorageBytes(storedBytes),
                        })}
                      </li>
                    )}
                  </ul>
                </AlertDescription>
              </Alert>
            )}

            {!hasActiveFilters &&
              !deleteSnapshot.reclaimEmptyOnly &&
              !deleteSnapshot.fromExport &&
              deleteSnapshot.maxId > 0 && (
                <div className='bg-muted/30 flex items-start gap-2.5 rounded-md border p-2.5'>
                  <Checkbox
                    id='chat-records-delete-include-newer'
                    checked={deleteIncludeNewer}
                    disabled={isDeleting}
                    onCheckedChange={(checked) =>
                      setDeleteIncludeNewer(Boolean(checked))
                    }
                    className='mt-0.5'
                  />
                  <Label
                    htmlFor='chat-records-delete-include-newer'
                    className='cursor-pointer text-xs leading-relaxed font-normal'
                  >
                    {t(
                      'Also truncate the entire table (including newly arriving records) to immediately reclaim all {{storage}} of disk bloat',
                      { storage: formatStorageBytes(storedBytes) }
                    )}
                  </Label>
                </div>
              )}

            <div className='border-destructive/30 bg-destructive/5 flex items-start gap-2.5 rounded-md border p-2.5'>
              <Checkbox
                id='chat-records-delete-second-confirm'
                checked={deleteSecondConfirmed}
                disabled={isDeleting}
                onCheckedChange={(checked) =>
                  setDeleteSecondConfirmed(Boolean(checked))
                }
                className='mt-0.5'
              />
              <Label
                htmlFor='chat-records-delete-second-confirm'
                className='cursor-pointer text-xs leading-relaxed font-medium'
              >
                {bulkDeleteSecondConfirmLabel}
              </Label>
            </div>
          </div>
        )}
      </ConfirmDialog>
    </>
  )
}
