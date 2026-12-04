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
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { ConfirmDialog } from '@/components/confirm-dialog'
import { ErrorState } from '@/components/error-state'
import { SectionPageLayout } from '@/components/layout'
import { LoadingState } from '@/components/loading-state'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { getAffiliateCode } from '@/features/wallet/api'
import { toIntlLocale } from '@/i18n/languages'
import { formatNumber, formatQuota } from '@/lib/format'
import { requireServerSuccess } from '@/lib/server-error-message'
import { useAuthStore } from '@/stores/auth-store'
import { useSystemConfigStore } from '@/stores/system-config-store'

import { getReferralOverview, transferReferralRebate } from './api'
import { InvitationCard } from './invitation-card'
import { InviteesTable } from './invitees-table'

export function Referrals() {
  const { t, i18n } = useTranslation()
  const locale = toIntlLocale(i18n.resolvedLanguage || i18n.language)
  useSystemConfigStore((state) => state.config.currency)
  const userId = useAuthStore((state) => state.auth.user?.id)
  const [pagination, setPagination] = useState({ pageIndex: 0, pageSize: 10 })
  const client = useQueryClient()
  const [confirmOpen, setConfirmOpen] = useState(false)
  const query = useQuery({
    queryKey: ['referrals', userId, pagination],
    queryFn: async () => {
      const [overview, affiliate] = await Promise.all([
        getReferralOverview(pagination.pageIndex + 1, pagination.pageSize),
        getAffiliateCode(),
      ])
      const code = requireServerSuccess(affiliate).data
      if (!overview || !code) {
        throw new Error(t('Failed to load referral rewards'))
      }
      return { ...overview, code }
    },
  })
  const transfer = useMutation({
    mutationFn: transferReferralRebate,
    onSuccess: async () => {
      setConfirmOpen(false)
      toast.success(t('Transfer successful'))
    },
    onSettled: () =>
      client.invalidateQueries({ queryKey: ['referrals', userId] }),
  })
  const data = query.data
  const available = data?.available_quota ?? 0
  const canTransfer =
    Boolean(data?.compliance_confirmed) &&
    available > 0 &&
    !query.isFetching &&
    !query.isError &&
    !transfer.isPending

  return (
    <SectionPageLayout>
      <SectionPageLayout.Title>{t('Referral Rewards')}</SectionPageLayout.Title>
      <SectionPageLayout.Content>
        {query.isPending && <LoadingState />}
        {query.isError && (
          <ErrorState
            title={t('Failed to load referral rewards')}
            onRetry={() => void query.refetch()}
          />
        )}
        {data && !query.isError && (
          <div className='mx-auto flex w-full max-w-7xl flex-col gap-5'>
            <dl
              aria-label={t('Referral statistics')}
              className='grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4'
            >
              {[
                [t('My rebate rate'), `${formatNumber(data.rate, locale)}%`],
                [
                  t('Invited user count'),
                  formatNumber(data.invited_count, locale),
                ],
                [t('Available rebates'), formatQuota(available)],
                [t('Lifetime rebates'), formatQuota(data.total_quota)],
              ].map(([label, value], index) => (
                <Card key={label}>
                  <CardContent className='space-y-3'>
                    <dt className='text-muted-foreground text-sm'>{label}</dt>
                    <dd
                      className={
                        index === 2
                          ? 'text-success text-2xl font-semibold break-all tabular-nums'
                          : 'text-2xl font-semibold break-all tabular-nums'
                      }
                    >
                      {value}
                    </dd>
                  </CardContent>
                </Card>
              ))}
            </dl>
            <InvitationCard code={data.code} rate={data.rate} />
            <Card role='region' aria-label={t('Transfer to Balance')}>
              <CardContent className='flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between'>
                <div className='space-y-2'>
                  <h3 className='font-semibold'>{t('Transfer to Balance')}</h3>
                  <p className='text-muted-foreground text-sm'>
                    {t(
                      'Transfer all available referral rewards to your account balance.'
                    )}
                  </p>
                  {!data.compliance_confirmed && (
                    <p className='text-muted-foreground text-sm'>
                      {t(
                        'Referral reward transfer is disabled until the administrator confirms compliance terms.'
                      )}
                    </p>
                  )}
                  {available === 0 && (
                    <p className='text-muted-foreground text-sm'>
                      {t('No rewards available to transfer')}
                    </p>
                  )}
                </div>
                <Button
                  className='shrink-0'
                  disabled={!canTransfer}
                  onClick={() => setConfirmOpen(true)}
                >
                  {t('Transfer to Balance')}
                </Button>
              </CardContent>
            </Card>
            <InviteesTable
              data={data.items}
              total={data.invited_count}
              pagination={pagination}
              onPaginationChange={setPagination}
            />
            <ConfirmDialog
              open={confirmOpen}
              onOpenChange={(open) => {
                if (!transfer.isPending) setConfirmOpen(open)
              }}
              title={t('Transfer Rewards')}
              desc={t(
                'Transfer {{amount}} in referral rewards to your balance?',
                { amount: formatQuota(available) }
              )}
              confirmText={t('Transfer')}
              isLoading={transfer.isPending}
              disabled={!canTransfer}
              handleConfirm={() => {
                if (canTransfer) transfer.mutate(available)
              }}
            />
          </div>
        )}
      </SectionPageLayout.Content>
    </SectionPageLayout>
  )
}
