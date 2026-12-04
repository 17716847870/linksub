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
import { keepPreviousData, useQuery } from '@tanstack/react-query'
import { Search, X } from 'lucide-react'
import { useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'

import {
  DataTablePagination,
  StaticDataTable,
  useDataTable,
} from '@/components/data-table'
import { ErrorState } from '@/components/error-state'
import { SectionPageLayout } from '@/components/layout'
import { LoadingState } from '@/components/loading-state'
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
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { toIntlLocale } from '@/i18n/languages'
import { formatNumber, formatQuota, formatTimestampToDate } from '@/lib/format'
import { useSystemConfigStore } from '@/stores/system-config-store'

import {
  getAdminReferralInviters,
  getAdminReferralRecords,
  getAdminReferralSummary,
  type AdminReferralSource,
} from './api'

function formatUserLabel(username: string, userId: number): string {
  if (!username) return `#${userId}`
  return `${username} (#${userId})`
}

function AdminInvitersSection(props: { locale: string }) {
  const { t } = useTranslation()
  const [pagination, setPagination] = useState({ pageIndex: 0, pageSize: 10 })
  const [searchInput, setSearchInput] = useState('')
  const [keyword, setKeyword] = useState('')

  const query = useQuery({
    queryKey: ['admin-referral-inviters', pagination, keyword],
    queryFn: () =>
      getAdminReferralInviters(
        pagination.pageIndex + 1,
        pagination.pageSize,
        keyword
      ),
    placeholderData: keepPreviousData,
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

  const handleSubmit = (event: FormEvent) => {
    event.preventDefault()
    setPagination((prev) => ({ ...prev, pageIndex: 0 }))
    setKeyword(searchInput.trim())
  }

  const handleClear = () => {
    setSearchInput('')
    setKeyword('')
    setPagination((prev) => ({ ...prev, pageIndex: 0 }))
  }

  return (
    <Card>
      <CardHeader className='flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between'>
        <CardTitle>{t('Rebates by inviter')}</CardTitle>
        <form
          onSubmit={handleSubmit}
          className='flex w-full items-center gap-2 sm:w-auto'
        >
          <InputGroup className='w-full sm:w-72'>
            <InputGroupAddon>
              <Search />
            </InputGroupAddon>
            <InputGroupInput
              aria-label={t('Search inviters')}
              placeholder={t('Search username, email, or user ID')}
              value={searchInput}
              onChange={(event) => setSearchInput(event.target.value)}
            />
            {searchInput && (
              <InputGroupAddon align='inline-end'>
                <InputGroupButton
                  type='button'
                  size='icon-xs'
                  aria-label={t('Clear search')}
                  onClick={handleClear}
                >
                  <X />
                </InputGroupButton>
              </InputGroupAddon>
            )}
          </InputGroup>
          <Button type='submit' size='sm' variant='outline'>
            {t('Search')}
          </Button>
        </form>
      </CardHeader>
      <CardContent className='min-w-0 space-y-4'>
        {query.isPending && <LoadingState />}
        {query.isError && (
          <ErrorState
            title={t('Failed to load referral inviters')}
            onRetry={() => void query.refetch()}
          />
        )}
        {!query.isPending && !query.isError && (
          <>
            <StaticDataTable
              data={items}
              getRowKey={(row) => row.user_id}
              tableProps={{ 'aria-label': t('Rebates by inviter') }}
              emptyContent={t('No referral inviters found')}
              columns={[
                {
                  id: 'inviter',
                  header: t('Inviter'),
                  cell: (row) => (
                    <span className='font-medium'>
                      {formatUserLabel(row.username, row.user_id)}
                    </span>
                  ),
                },
                {
                  id: 'email',
                  header: t('Email'),
                  cell: (row) => row.email || '-',
                },
                {
                  id: 'invited_count',
                  header: t('Invited users'),
                  className: 'text-right',
                  cellClassName: 'text-right tabular-nums',
                  cell: (row) => formatNumber(row.invited_count, props.locale),
                },
                {
                  id: 'rebate_count',
                  header: t('Rebate count'),
                  className: 'text-right',
                  cellClassName: 'text-right tabular-nums',
                  cell: (row) => formatNumber(row.rebate_count, props.locale),
                },
                {
                  id: 'available_quota',
                  header: t('Pending transfer'),
                  className: 'text-right',
                  cellClassName: 'text-right tabular-nums',
                  cell: (row) => formatQuota(row.available_quota),
                },
                {
                  id: 'transferred_quota',
                  header: t('Transferred'),
                  className: 'text-right',
                  cellClassName: 'text-right tabular-nums',
                  cell: (row) => formatQuota(row.transferred_quota),
                },
                {
                  id: 'total_quota',
                  header: t('Total rebates'),
                  className: 'text-right',
                  cellClassName: 'text-right tabular-nums',
                  cell: (row) => (
                    <span className='text-success font-medium'>
                      {formatQuota(row.total_quota)}
                    </span>
                  ),
                },
              ]}
            />
            <DataTablePagination table={table} compact />
          </>
        )}
      </CardContent>
    </Card>
  )
}

function AdminRecordsSection(props: { locale: string }) {
  const { t } = useTranslation()
  const [pagination, setPagination] = useState({ pageIndex: 0, pageSize: 10 })
  const [searchInput, setSearchInput] = useState('')
  const [keyword, setKeyword] = useState('')
  const [source, setSource] = useState<AdminReferralSource>('')

  const query = useQuery({
    queryKey: ['admin-referral-records', pagination, keyword, source],
    queryFn: () =>
      getAdminReferralRecords(
        pagination.pageIndex + 1,
        pagination.pageSize,
        keyword,
        source
      ),
    placeholderData: keepPreviousData,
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

  const sourceOptions = [
    { value: 'all', label: t('All sources') },
    { value: 'topup', label: t('Top-up') },
    { value: 'redemption', label: t('Redemption code') },
    { value: 'admin_adjustment', label: t('Admin adjustment') },
  ]

  const renderSourceLabel = (value: string) => {
    switch (value) {
      case 'topup':
        return t('Top-up')
      case 'redemption':
        return t('Redemption code')
      case 'admin_adjustment':
        return t('Admin adjustment')
      default:
        return value
    }
  }

  const handleSubmit = (event: FormEvent) => {
    event.preventDefault()
    setPagination((prev) => ({ ...prev, pageIndex: 0 }))
    setKeyword(searchInput.trim())
  }

  const handleClear = () => {
    setSearchInput('')
    setKeyword('')
    setPagination((prev) => ({ ...prev, pageIndex: 0 }))
  }

  return (
    <Card>
      <CardHeader className='flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between'>
        <CardTitle>{t('Rebate records')}</CardTitle>
        <div className='flex w-full flex-col gap-2 sm:w-auto sm:flex-row sm:items-center'>
          <Select
            items={sourceOptions}
            value={source || 'all'}
            onValueChange={(value) => {
              const next: AdminReferralSource =
                value === 'topup' ||
                value === 'redemption' ||
                value === 'admin_adjustment'
                  ? value
                  : ''
              setSource(next)
              setPagination((prev) => ({ ...prev, pageIndex: 0 }))
            }}
          >
            <SelectTrigger
              aria-label={t('Filter by source')}
              className='h-8 w-full sm:w-40'
            >
              <SelectValue />
            </SelectTrigger>
            <SelectContent alignItemWithTrigger={false}>
              <SelectGroup>
                {sourceOptions.map((option) => (
                  <SelectItem key={option.value} value={option.value}>
                    {option.label}
                  </SelectItem>
                ))}
              </SelectGroup>
            </SelectContent>
          </Select>
          <form
            onSubmit={handleSubmit}
            className='flex w-full items-center gap-2 sm:w-auto'
          >
            <InputGroup className='w-full sm:w-72'>
              <InputGroupAddon>
                <Search />
              </InputGroupAddon>
              <InputGroupInput
                aria-label={t('Search rebate records')}
                placeholder={t('Search inviter or invitee')}
                value={searchInput}
                onChange={(event) => setSearchInput(event.target.value)}
              />
              {searchInput && (
                <InputGroupAddon align='inline-end'>
                  <InputGroupButton
                    type='button'
                    size='icon-xs'
                    aria-label={t('Clear search')}
                    onClick={handleClear}
                  >
                    <X />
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
            title={t('Failed to load rebate records')}
            onRetry={() => void query.refetch()}
          />
        )}
        {!query.isPending && !query.isError && (
          <>
            <StaticDataTable
              data={items}
              getRowKey={(row) => row.id}
              tableProps={{ 'aria-label': t('Rebate records') }}
              emptyContent={t('No rebate records found')}
              columns={[
                {
                  id: 'created_at',
                  header: t('Time'),
                  cellClassName: 'tabular-nums',
                  cell: (row) => formatTimestampToDate(row.created_at),
                },
                {
                  id: 'inviter',
                  header: t('Inviter'),
                  cell: (row) =>
                    formatUserLabel(row.inviter_username, row.inviter_id),
                },
                {
                  id: 'invitee',
                  header: t('Invitee'),
                  cell: (row) =>
                    formatUserLabel(row.invitee_username, row.invitee_id),
                },
                {
                  id: 'source',
                  header: t('Source'),
                  cell: (row) => (
                    <div className='flex flex-col gap-0.5'>
                      <Badge variant='secondary' className='w-fit'>
                        {renderSourceLabel(row.source)}
                      </Badge>
                      {row.source === 'admin_adjustment' &&
                        row.operator_username && (
                          <span className='text-muted-foreground text-xs'>
                            {row.operator_username}
                          </span>
                        )}
                    </div>
                  ),
                },
                {
                  id: 'credited_quota',
                  header: t('Credited amount'),
                  className: 'text-right',
                  cellClassName: 'text-right tabular-nums',
                  cell: (row) => formatQuota(row.credited_quota),
                },
                {
                  id: 'rate',
                  header: t('Rate'),
                  className: 'text-right',
                  cellClassName: 'text-right tabular-nums',
                  cell: (row) => `${formatNumber(row.rate, props.locale)}%`,
                },
                {
                  id: 'quota',
                  header: t('Rebate amount'),
                  className: 'text-right',
                  cellClassName: 'text-right tabular-nums',
                  cell: (row) => (
                    <span className='text-success font-medium'>
                      {formatQuota(row.quota)}
                    </span>
                  ),
                },
              ]}
            />
            <DataTablePagination table={table} compact />
          </>
        )}
      </CardContent>
    </Card>
  )
}

export function AdminReferrals() {
  const { t, i18n } = useTranslation()
  const locale = toIntlLocale(i18n.resolvedLanguage || i18n.language)
  useSystemConfigStore((state) => state.config.currency)

  const summaryQuery = useQuery({
    queryKey: ['admin-referral-summary'],
    queryFn: getAdminReferralSummary,
  })
  const summary = summaryQuery.data

  return (
    <SectionPageLayout>
      <SectionPageLayout.Title>{t('Referral Rebates')}</SectionPageLayout.Title>
      <SectionPageLayout.Content>
        {summaryQuery.isPending && <LoadingState />}
        {summaryQuery.isError && (
          <ErrorState
            title={t('Failed to load referral rebate summary')}
            onRetry={() => void summaryQuery.refetch()}
          />
        )}
        {summary && !summaryQuery.isError && (
          <div className='mx-auto flex w-full max-w-7xl flex-col gap-5'>
            <dl
              aria-label={t('Platform referral statistics')}
              className='grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4'
            >
              <Card>
                <CardContent className='space-y-2'>
                  <dt className='text-muted-foreground text-sm'>
                    {t('Total rebates issued')}
                  </dt>
                  <dd className='text-2xl font-semibold break-all tabular-nums'>
                    {formatQuota(summary.total_quota)}
                  </dd>
                  <p className='text-muted-foreground text-xs'>
                    {t('Current rate: {{rate}}%', {
                      rate: formatNumber(summary.rate, locale),
                    })}
                  </p>
                </CardContent>
              </Card>
              <Card>
                <CardContent className='space-y-2'>
                  <dt className='text-muted-foreground text-sm'>
                    {t('Pending transfer')}
                  </dt>
                  <dd className='text-success text-2xl font-semibold break-all tabular-nums'>
                    {formatQuota(summary.available_quota)}
                  </dd>
                </CardContent>
              </Card>
              <Card>
                <CardContent className='space-y-2'>
                  <dt className='text-muted-foreground text-sm'>
                    {t('Transferred rebates')}
                  </dt>
                  <dd className='text-2xl font-semibold break-all tabular-nums'>
                    {formatQuota(summary.transferred_quota)}
                  </dd>
                </CardContent>
              </Card>
              <Card>
                <CardContent className='space-y-2'>
                  <dt className='text-muted-foreground text-sm'>
                    {t('Invited users')}
                  </dt>
                  <dd className='text-2xl font-semibold break-all tabular-nums'>
                    {formatNumber(summary.invited_count, locale)}
                  </dd>
                  <p className='text-muted-foreground text-xs'>
                    {t('{{inviters}} inviters · {{records}} records', {
                      inviters: formatNumber(summary.inviter_count, locale),
                      records: formatNumber(summary.rebate_count, locale),
                    })}
                  </p>
                </CardContent>
              </Card>
            </dl>

            <Tabs defaultValue='inviters'>
              <TabsList>
                <TabsTrigger value='inviters'>{t('By inviter')}</TabsTrigger>
                <TabsTrigger value='records'>{t('Rebate records')}</TabsTrigger>
              </TabsList>
              <TabsContent value='inviters' className='mt-4'>
                <AdminInvitersSection locale={locale} />
              </TabsContent>
              <TabsContent value='records' className='mt-4'>
                <AdminRecordsSection locale={locale} />
              </TabsContent>
            </Tabs>
          </div>
        )}
      </SectionPageLayout.Content>
    </SectionPageLayout>
  )
}
