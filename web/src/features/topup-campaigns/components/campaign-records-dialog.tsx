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
import { type FormEvent, useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'

import {
  DataTablePagination,
  StaticDataTable,
  useDataTable,
} from '@/components/data-table'
import { Dialog } from '@/components/dialog'
import { ErrorState } from '@/components/error-state'
import { LoadingState } from '@/components/loading-state'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
  InputGroup,
  InputGroupAddon,
  InputGroupButton,
  InputGroupInput,
} from '@/components/ui/input-group'
import { toIntlLocale } from '@/i18n/languages'
import { formatNumber, formatQuota, formatTimestampToDate } from '@/lib/format'
import { useSystemConfigStore } from '@/stores/system-config-store'

import { getTopUpCampaign, listTopUpCampaignRecords } from '../api'
import type { TopUpCampaign, TopUpCampaignRecord } from '../types'

interface CampaignRecordsDialogProps {
  campaign: TopUpCampaign | null
  open: boolean
  onOpenChange: (open: boolean) => void
}

function formatRecordUser(record: TopUpCampaignRecord): string {
  if (!record.username) return `#${record.user_id}`
  return `${record.username} (#${record.user_id})`
}

export function CampaignRecordsDialog(props: CampaignRecordsDialogProps) {
  const { t, i18n } = useTranslation()
  const locale = toIntlLocale(i18n.resolvedLanguage || i18n.language)
  useSystemConfigStore((state) => state.config.currency)
  const campaign = props.campaign
  const [pagination, setPagination] = useState({ pageIndex: 0, pageSize: 10 })
  const [searchInput, setSearchInput] = useState('')
  const [keyword, setKeyword] = useState('')

  useEffect(() => {
    if (props.open) {
      setPagination({ pageIndex: 0, pageSize: 10 })
      setSearchInput('')
      setKeyword('')
    }
  }, [props.open, campaign?.id])

  const campaignQuery = useQuery({
    queryKey: ['topup-campaign', campaign?.id],
    queryFn: () => getTopUpCampaign(campaign?.id ?? 0),
    enabled: props.open && Boolean(campaign?.id),
  })
  const summaryCampaign = campaignQuery.data ?? campaign

  const query = useQuery({
    queryKey: ['topup-campaign-records', campaign?.id, pagination, keyword],
    queryFn: () =>
      listTopUpCampaignRecords(
        campaign?.id ?? 0,
        pagination.pageIndex + 1,
        pagination.pageSize,
        keyword
      ),
    enabled: props.open && Boolean(campaign?.id),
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

  const handleSearch = (event: FormEvent) => {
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
    <Dialog
      open={props.open}
      onOpenChange={props.onOpenChange}
      title={
        summaryCampaign
          ? t('Campaign Records — {{name}}', { name: summaryCampaign.name })
          : t('Campaign Records')
      }
      description={t(
        'Redemptions that matched this campaign and received a bonus.'
      )}
      contentClassName='sm:max-w-4xl'
      bodyClassName='space-y-4'
    >
      {summaryCampaign && (
        <dl className='grid grid-cols-1 gap-3 sm:grid-cols-3'>
          <div className='bg-muted/30 rounded-lg border p-3'>
            <dt className='text-muted-foreground text-xs'>
              {t('Participations')}
            </dt>
            <dd className='mt-1 text-lg font-semibold tabular-nums'>
              {formatNumber(summaryCampaign.total_redemptions, locale)}
            </dd>
          </div>
          <div className='bg-muted/30 rounded-lg border p-3'>
            <dt className='text-muted-foreground text-xs'>
              {t('Base top-up total')}
            </dt>
            <dd className='mt-1 text-lg font-semibold tabular-nums'>
              {formatQuota(summaryCampaign.total_base_quota)}
            </dd>
          </div>
          <div className='bg-muted/30 rounded-lg border p-3'>
            <dt className='text-muted-foreground text-xs'>
              {t('Total bonus issued')}
            </dt>
            <dd className='text-success mt-1 text-lg font-semibold tabular-nums'>
              {formatQuota(summaryCampaign.total_bonus_quota)}
            </dd>
          </div>
        </dl>
      )}

      <form
        role='search'
        onSubmit={handleSearch}
        className='flex items-center gap-2'
      >
        <InputGroup className='max-w-sm flex-1'>
          <InputGroupAddon>
            <Search aria-hidden='true' />
          </InputGroupAddon>
          <InputGroupInput
            aria-label={t('Search campaign records')}
            placeholder={t('Search username, user ID, or code ID')}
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
                <X aria-hidden='true' />
              </InputGroupButton>
            </InputGroupAddon>
          )}
        </InputGroup>
        <Button type='submit' size='sm' variant='outline'>
          {t('Search')}
        </Button>
      </form>

      {query.isPending && <LoadingState />}
      {query.isError && (
        <ErrorState
          title={t('Failed to load campaign records')}
          onRetry={() => void query.refetch()}
        />
      )}
      {!query.isPending && !query.isError && (
        <>
          <StaticDataTable
            data={items}
            getRowKey={(row) => row.id}
            tableProps={{ 'aria-label': t('Campaign Records') }}
            emptyContent={t('No campaign records found')}
            columns={[
              {
                id: 'created_at',
                header: t('Time'),
                cellClassName: 'tabular-nums',
                cell: (row) => formatTimestampToDate(row.created_at),
              },
              {
                id: 'user',
                header: t('User'),
                cell: (row) => formatRecordUser(row),
              },
              {
                id: 'redemption_id',
                header: t('Code ID'),
                cellClassName: 'tabular-nums',
                cell: (row) => `#${row.redemption_id}`,
              },
              {
                id: 'rule',
                header: t('Matched Rule'),
                cell: (row) => (
                  <Badge variant='secondary'>
                    {row.rule_match === 'exact'
                      ? t('Exact amount')
                      : t('Amount range')}
                    {row.bonus_type === 'percent'
                      ? ` · ${formatNumber(row.bonus_percent, locale)}%`
                      : ''}
                  </Badge>
                ),
              },
              {
                id: 'base_quota',
                header: t('Base amount'),
                className: 'text-right',
                cellClassName: 'text-right tabular-nums',
                cell: (row) => formatQuota(row.base_quota),
              },
              {
                id: 'bonus_quota',
                header: t('Bonus amount'),
                className: 'text-right',
                cellClassName: 'text-right tabular-nums',
                cell: (row) => (
                  <span className='text-success font-medium'>
                    +{formatQuota(row.bonus_quota)}
                  </span>
                ),
              },
            ]}
          />
          <DataTablePagination table={table} compact />
        </>
      )}
    </Dialog>
  )
}
