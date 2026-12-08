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
import {
  keepPreviousData,
  useMutation,
  useQuery,
  useQueryClient,
} from '@tanstack/react-query'
import { History, Pencil, Plus, Power, Search, Trash2, X } from 'lucide-react'
import { type FormEvent, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { ConfirmDialog } from '@/components/confirm-dialog'
import {
  DataTablePagination,
  StaticDataTable,
  useDataTable,
} from '@/components/data-table'
import { ErrorState } from '@/components/error-state'
import { SectionPageLayout } from '@/components/layout'
import { LoadingState } from '@/components/loading-state'
import { StatusBadge, type StatusVariant } from '@/components/status-badge'
import { TableId } from '@/components/table-id'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import {
  InputGroup,
  InputGroupAddon,
  InputGroupButton,
  InputGroupInput,
} from '@/components/ui/input-group'
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { toIntlLocale } from '@/i18n/languages'
import { formatNumber, formatQuota, formatTimestampToDate } from '@/lib/format'
import { handleServerError } from '@/lib/handle-server-error'
import { useSystemConfigStore } from '@/stores/system-config-store'

import {
  deleteTopUpCampaign,
  listTopUpCampaigns,
  updateTopUpCampaignStatus,
} from './api'
import { CampaignMutateDrawer } from './components/campaign-mutate-drawer'
import { CampaignRecordsDialog } from './components/campaign-records-dialog'
import {
  formatCampaignRuleSummary,
  getCampaignRuleKey,
  getCampaignRuntimeStatus,
} from './lib/rules'
import {
  TOPUP_CAMPAIGN_STATUS,
  type TopUpCampaign,
  type TopUpCampaignRuntimeStatus,
  type TopUpCampaignStatusFilter,
} from './types'

const RUNTIME_STATUS_BADGE: Record<
  TopUpCampaignRuntimeStatus,
  { labelKey: string; variant: StatusVariant }
> = {
  active: { labelKey: 'Active', variant: 'success' },
  upcoming: { labelKey: 'Upcoming', variant: 'info' },
  ended: { labelKey: 'Ended', variant: 'neutral' },
  disabled: { labelKey: 'Disabled', variant: 'warning' },
}

export function TopUpCampaigns() {
  const { t, i18n } = useTranslation()
  const locale = toIntlLocale(i18n.resolvedLanguage || i18n.language)
  const queryClient = useQueryClient()
  useSystemConfigStore((state) => state.config.currency)

  const [pagination, setPagination] = useState({ pageIndex: 0, pageSize: 10 })
  const [searchInput, setSearchInput] = useState('')
  const [keyword, setKeyword] = useState('')
  const [statusFilter, setStatusFilter] =
    useState<TopUpCampaignStatusFilter>('')

  const [drawerOpen, setDrawerOpen] = useState(false)
  const [editingCampaign, setEditingCampaign] = useState<TopUpCampaign | null>(
    null
  )
  const [recordsCampaign, setRecordsCampaign] = useState<TopUpCampaign | null>(
    null
  )
  const [deletingCampaign, setDeletingCampaign] =
    useState<TopUpCampaign | null>(null)

  const query = useQuery({
    queryKey: ['topup-campaigns', pagination, keyword, statusFilter],
    queryFn: () =>
      listTopUpCampaigns(
        pagination.pageIndex + 1,
        pagination.pageSize,
        keyword,
        statusFilter
      ),
    placeholderData: keepPreviousData,
  })

  const refreshList = () => {
    void queryClient.invalidateQueries({ queryKey: ['topup-campaigns'] })
    void queryClient.invalidateQueries({ queryKey: ['topup-campaign'] })
    void queryClient.invalidateQueries({ queryKey: ['topup-campaign-records'] })
    void queryClient.invalidateQueries({ queryKey: ['topup-campaign-banner'] })
  }

  const toggleStatusMutation = useMutation({
    mutationFn: (campaign: TopUpCampaign) => {
      const nextStatus =
        campaign.status === TOPUP_CAMPAIGN_STATUS.ENABLED
          ? TOPUP_CAMPAIGN_STATUS.DISABLED
          : TOPUP_CAMPAIGN_STATUS.ENABLED
      return updateTopUpCampaignStatus(campaign.id, nextStatus)
    },
    onSuccess: (updated) => {
      toast.success(
        updated.status === TOPUP_CAMPAIGN_STATUS.ENABLED
          ? t('Campaign enabled')
          : t('Campaign disabled')
      )
      refreshList()
    },
    onError: (error) => {
      handleServerError(error)
    },
  })

  const deleteMutation = useMutation({
    mutationFn: (id: number) => deleteTopUpCampaign(id),
    onSuccess: () => {
      toast.success(t('Campaign deleted successfully'))
      setDeletingCampaign(null)
      refreshList()
    },
    onError: (error) => {
      handleServerError(error)
    },
  })

  const items = query.data?.items ?? []
  const total = query.data?.total ?? 0
  const { table } = useDataTable({
    data: items,
    columns: [],
    manualPagination: true,
    totalCount: total,
    pagination,
    onPaginationChange: setPagination,
  })

  const statusOptions = [
    { value: 'all', label: t('All statuses') },
    { value: 'active', label: t('Active') },
    { value: 'upcoming', label: t('Upcoming') },
    { value: 'ended', label: t('Ended') },
    { value: 'disabled', label: t('Disabled') },
  ]

  const handleSearchSubmit = (event: FormEvent) => {
    event.preventDefault()
    setPagination((prev) => ({ ...prev, pageIndex: 0 }))
    setKeyword(searchInput.trim())
  }

  const handleClearSearch = () => {
    setSearchInput('')
    setKeyword('')
    setPagination((prev) => ({ ...prev, pageIndex: 0 }))
  }

  const handleOpenCreate = () => {
    setEditingCampaign(null)
    setDrawerOpen(true)
  }

  const handleOpenEdit = (campaign: TopUpCampaign) => {
    setEditingCampaign(campaign)
    setDrawerOpen(true)
  }

  return (
    <>
      <SectionPageLayout>
        <SectionPageLayout.Title>
          {t('Top-up Campaigns')}
        </SectionPageLayout.Title>
        <SectionPageLayout.Actions>
          <Button size='sm' onClick={handleOpenCreate}>
            <Plus className='mr-1.5 h-4 w-4' aria-hidden='true' />
            {t('Create Campaign')}
          </Button>
        </SectionPageLayout.Actions>
        <SectionPageLayout.Content>
          <div className='flex w-full flex-col gap-5'>
            <Card>
              <CardHeader className='flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between'>
                <CardTitle>{t('Campaign list')}</CardTitle>
                <div className='flex w-full flex-col gap-2 sm:w-auto sm:flex-row sm:items-center'>
                  <Select
                    items={statusOptions}
                    value={statusFilter || 'all'}
                    onValueChange={(value) => {
                      const next: TopUpCampaignStatusFilter =
                        value === 'active' ||
                        value === 'upcoming' ||
                        value === 'ended' ||
                        value === 'disabled'
                          ? value
                          : ''
                      setStatusFilter(next)
                      setPagination((prev) => ({ ...prev, pageIndex: 0 }))
                    }}
                  >
                    <SelectTrigger
                      aria-label={t('Filter by status')}
                      className='h-8 w-full sm:w-36'
                    >
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent alignItemWithTrigger={false}>
                      <SelectGroup>
                        {statusOptions.map((option) => (
                          <SelectItem key={option.value} value={option.value}>
                            {option.label}
                          </SelectItem>
                        ))}
                      </SelectGroup>
                    </SelectContent>
                  </Select>
                  <form
                    role='search'
                    onSubmit={handleSearchSubmit}
                    className='flex w-full items-center gap-2 sm:w-auto'
                  >
                    <InputGroup className='w-full sm:w-64'>
                      <InputGroupAddon>
                        <Search aria-hidden='true' />
                      </InputGroupAddon>
                      <InputGroupInput
                        aria-label={t('Search campaigns')}
                        placeholder={t('Search campaign name or ID')}
                        value={searchInput}
                        onChange={(event) => setSearchInput(event.target.value)}
                      />
                      {searchInput && (
                        <InputGroupAddon align='inline-end'>
                          <InputGroupButton
                            type='button'
                            size='icon-xs'
                            aria-label={t('Clear search')}
                            onClick={handleClearSearch}
                          >
                            <X aria-hidden='true' />
                          </InputGroupButton>
                        </InputGroupAddon>
                      )}
                    </InputGroup>
                    <Button type='submit' size='sm' variant='outline'>
                      {t('Search')}
                    </Button>
                  </form>
                </div>
              </CardHeader>

              <CardContent className='min-w-0 space-y-4'>
                {query.isPending && <LoadingState />}
                {query.isError && (
                  <ErrorState
                    title={t('Failed to load top-up campaigns')}
                    onRetry={() => void query.refetch()}
                  />
                )}
                {!query.isPending && !query.isError && (
                  <>
                    <StaticDataTable
                      data={items}
                      getRowKey={(row) => row.id}
                      tableProps={{ 'aria-label': t('Top-up Campaigns') }}
                      emptyContent={t('No top-up campaigns found')}
                      columns={[
                        {
                          id: 'id',
                          header: t('ID'),
                          className: 'w-14',
                          cellClassName: 'w-14',
                          cell: (row) => <TableId value={row.id} />,
                        },
                        {
                          id: 'name',
                          header: t('Campaign'),
                          className: 'w-[220px]',
                          cellClassName:
                            'w-[220px] max-w-[240px] whitespace-normal',
                          cell: (row) => (
                            <div className='max-w-[220px] min-w-0 space-y-1 py-1'>
                              <div
                                className='truncate font-medium'
                                title={row.name}
                              >
                                {row.name}
                              </div>
                              {row.description && (
                                <p
                                  data-table-text='secondary'
                                  title={row.description}
                                  className='text-muted-foreground line-clamp-1 break-words whitespace-normal'
                                >
                                  {row.description}
                                </p>
                              )}
                              <div className='flex flex-wrap gap-1'>
                                {row.exclude_referral_rebate && (
                                  <Badge
                                    variant='outline'
                                    data-table-text='secondary'
                                    className='h-5 px-1.5 font-normal'
                                  >
                                    {t('Excluded from referral rebates')}
                                  </Badge>
                                )}
                                {row.show_banner && (
                                  <Badge
                                    variant='secondary'
                                    data-table-text='secondary'
                                    className='h-5 px-1.5 font-normal'
                                    title={
                                      row.banner_start_time > 0
                                        ? t('Warmup from {{time}}', {
                                            time: formatTimestampToDate(
                                              row.banner_start_time
                                            ),
                                          })
                                        : t('Banner enabled')
                                    }
                                  >
                                    {t('Banner on')}
                                  </Badge>
                                )}
                              </div>
                            </div>
                          ),
                        },
                        {
                          id: 'status',
                          header: t('Status'),
                          className: 'w-24 whitespace-nowrap',
                          cellClassName: 'w-24 whitespace-nowrap',
                          cell: (row) => {
                            const runtime = getCampaignRuntimeStatus(row)
                            const cfg = RUNTIME_STATUS_BADGE[runtime]
                            const label = t(cfg.labelKey)
                            return (
                              <StatusBadge
                                type='text'
                                title={label}
                                variant={cfg.variant}
                                copyable={false}
                                className='max-w-none shrink-0'
                              >
                                <span>{label}</span>
                              </StatusBadge>
                            )
                          },
                        },
                        {
                          id: 'schedule',
                          header: t('Schedule'),
                          className: 'w-44 whitespace-nowrap',
                          cellClassName: 'w-44 whitespace-nowrap tabular-nums',
                          cell: (row) => (
                            <div className='space-y-0.5 py-1'>
                              <div data-table-text='secondary'>
                                {formatTimestampToDate(row.start_time)}
                              </div>
                              <div
                                data-table-text='secondary'
                                className='text-muted-foreground'
                              >
                                {formatTimestampToDate(row.end_time)}
                              </div>
                            </div>
                          ),
                        },
                        {
                          id: 'rules',
                          header: t('Bonus Rules'),
                          className: 'min-w-[200px]',
                          cellClassName:
                            'min-w-[200px] max-w-[280px] whitespace-normal',
                          cell: (row) => (
                            <div className='flex max-w-[280px] flex-wrap gap-1 py-1'>
                              {row.rules.map((rule) => (
                                <Badge
                                  key={`${row.id}-${getCampaignRuleKey(rule)}`}
                                  variant='secondary'
                                  data-table-text='secondary'
                                  className='h-5 px-1.5 font-normal whitespace-nowrap'
                                >
                                  {formatCampaignRuleSummary(rule, t, locale)}
                                </Badge>
                              ))}
                            </div>
                          ),
                        },
                        {
                          id: 'stats',
                          header: t('Performance'),
                          className: 'w-36 text-right whitespace-nowrap',
                          cellClassName:
                            'w-36 text-right whitespace-nowrap tabular-nums',
                          cell: (row) => (
                            <div className='space-y-0.5 py-1'>
                              <div data-table-text='secondary'>
                                {t('{{count}} redemptions', {
                                  count: formatNumber(
                                    row.total_redemptions,
                                    locale
                                  ),
                                })}
                              </div>
                              <div
                                data-table-text='secondary'
                                className='text-muted-foreground'
                              >
                                {t('Base: {{amount}}', {
                                  amount: formatQuota(row.total_base_quota),
                                })}
                              </div>
                              <div
                                data-table-text='secondary'
                                className='text-success font-medium'
                              >
                                {t('Bonus: {{amount}}', {
                                  amount: formatQuota(row.total_bonus_quota),
                                })}
                              </div>
                            </div>
                          ),
                        },
                        {
                          id: 'actions',
                          header: t('Actions'),
                          className: 'w-36 text-right whitespace-nowrap',
                          cellClassName: 'w-36 text-right whitespace-nowrap',
                          cell: (row) => {
                            const isEnabled =
                              row.status === TOPUP_CAMPAIGN_STATUS.ENABLED
                            return (
                              <div className='flex items-center justify-end gap-1'>
                                <Button
                                  type='button'
                                  variant='ghost'
                                  size='icon-sm'
                                  aria-label={t('View records')}
                                  title={t('View records')}
                                  onClick={() => setRecordsCampaign(row)}
                                >
                                  <History
                                    className='h-4 w-4'
                                    aria-hidden='true'
                                  />
                                </Button>
                                <Button
                                  type='button'
                                  variant='ghost'
                                  size='icon-sm'
                                  aria-label={
                                    isEnabled ? t('Disable') : t('Enable')
                                  }
                                  title={isEnabled ? t('Disable') : t('Enable')}
                                  disabled={toggleStatusMutation.isPending}
                                  onClick={() =>
                                    toggleStatusMutation.mutate(row)
                                  }
                                >
                                  <Power
                                    className='h-4 w-4'
                                    aria-hidden='true'
                                  />
                                </Button>
                                <Button
                                  type='button'
                                  variant='ghost'
                                  size='icon-sm'
                                  aria-label={t('Edit')}
                                  title={t('Edit')}
                                  onClick={() => handleOpenEdit(row)}
                                >
                                  <Pencil
                                    className='h-4 w-4'
                                    aria-hidden='true'
                                  />
                                </Button>
                                <Button
                                  type='button'
                                  variant='ghost'
                                  size='icon-sm'
                                  aria-label={t('Delete')}
                                  title={t('Delete')}
                                  onClick={() => setDeletingCampaign(row)}
                                >
                                  <Trash2
                                    className='text-destructive h-4 w-4'
                                    aria-hidden='true'
                                  />
                                </Button>
                              </div>
                            )
                          },
                        },
                      ]}
                    />
                    <DataTablePagination table={table} compact />
                  </>
                )}
              </CardContent>
            </Card>
          </div>
        </SectionPageLayout.Content>
      </SectionPageLayout>

      <CampaignMutateDrawer
        open={drawerOpen}
        onOpenChange={setDrawerOpen}
        currentCampaign={editingCampaign}
        onSaved={refreshList}
      />

      <CampaignRecordsDialog
        campaign={recordsCampaign}
        open={Boolean(recordsCampaign)}
        onOpenChange={(open) => {
          if (!open) setRecordsCampaign(null)
        }}
      />

      <ConfirmDialog
        open={Boolean(deletingCampaign)}
        onOpenChange={(open) => {
          if (!open) setDeletingCampaign(null)
        }}
        title={t('Delete Top-up Campaign')}
        desc={t(
          'Are you sure you want to delete campaign "{{name}}"? Historical participation records will be kept for accounting.',
          { name: deletingCampaign?.name ?? '' }
        )}
        confirmText={t('Delete')}
        destructive
        isLoading={deleteMutation.isPending}
        handleConfirm={() => {
          if (deletingCampaign) {
            deleteMutation.mutate(deletingCampaign.id)
          }
        }}
      />
    </>
  )
}
