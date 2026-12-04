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
import type { OnChangeFn, PaginationState } from '@tanstack/react-table'
import { useTranslation } from 'react-i18next'

import {
  DataTablePagination,
  StaticDataTable,
  useDataTable,
} from '@/components/data-table'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { formatQuota, formatTimestampToDate } from '@/lib/format'

import type { ReferralInvitee } from './api'

interface InviteesTableProps {
  data: ReferralInvitee[]
  total: number
  pagination: PaginationState
  onPaginationChange: OnChangeFn<PaginationState>
}

export function InviteesTable(props: InviteesTableProps) {
  const { t } = useTranslation()
  const { table } = useDataTable({
    data: props.data,
    columns: [],
    manualPagination: true,
    totalCount: props.total,
    pagination: props.pagination,
    onPaginationChange: props.onPaginationChange,
  })
  return (
    <Card>
      <CardHeader>
        <CardTitle>{t('Invited users')}</CardTitle>
      </CardHeader>
      <CardContent className='min-w-0 space-y-4'>
        <StaticDataTable
          data={props.data}
          getRowKey={(row) => row.id}
          tableProps={{ 'aria-label': t('Invited users') }}
          emptyContent={t('No invited users yet')}
          columns={[
            { id: 'email', header: t('Email'), cell: (row) => row.email },
            {
              id: 'username',
              header: t('Username'),
              cell: (row) => row.username || '-',
            },
            {
              id: 'rebate',
              header: t('Cumulative rebates'),
              cell: (row) => (
                <span className='text-success tabular-nums'>
                  {formatQuota(row.rebate_quota)}
                </span>
              ),
            },
            {
              id: 'created',
              header: t('Registration time'),
              cell: (row) => formatTimestampToDate(row.created_at),
            },
          ]}
        />
        <DataTablePagination table={table} compact />
      </CardContent>
    </Card>
  )
}
