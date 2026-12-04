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
import { useTranslation } from 'react-i18next'

import { CopyButton } from '@/components/copy-button'
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { generateAffiliateLink } from '@/features/wallet/lib/affiliate'

export function InvitationCard(props: { code: string; rate: number }) {
  const { t } = useTranslation()
  const link = generateAffiliateLink(props.code)

  return (
    <Card>
      <CardHeader>
        <CardTitle>{t('Referral Rewards')}</CardTitle>
        <CardDescription>
          {t('Invite new users to top up and earn referral rebates.')}
        </CardDescription>
      </CardHeader>
      <CardContent className='space-y-5'>
        <div className='grid min-w-0 gap-4 lg:grid-cols-2'>
          {[
            {
              id: 'referral-code',
              label: t('My invitation code'),
              value: props.code,
              copy: t('Copy invitation code'),
            },
            {
              id: 'referral-link',
              label: t('Invitation link'),
              value: link,
              copy: t('Copy invitation link'),
            },
          ].map((field) => (
            <div key={field.id} className='min-w-0 space-y-2'>
              <Label htmlFor={field.id}>{field.label}</Label>
              <div className='flex min-w-0 flex-wrap gap-2 sm:flex-nowrap'>
                <Input
                  id={field.id}
                  value={field.value}
                  readOnly
                  className='min-w-0 flex-1 font-mono'
                />
                <CopyButton
                  value={field.value}
                  variant='outline'
                  size='default'
                  aria-label={field.copy}
                >
                  {field.copy}
                </CopyButton>
              </div>
            </div>
          ))}
        </div>
        <div className='bg-muted/40 space-y-2 rounded-lg border p-4'>
          <h3 className='text-sm font-medium'>{t('How it works')}</h3>
          <ol className='text-muted-foreground list-decimal space-y-2 pl-5 text-sm'>
            <li>{t('Share your invitation code or link with new users.')}</li>
            <li>
              {t(
                'Earn {{rate}}% of eligible balance increases from your invitees: paid top-ups, redemption codes, and administrator adjustments marked for rebates.',
                { rate: props.rate }
              )}
            </li>
            <li>
              {t(
                'Transfer rebates to your balance anytime. Registration gifts, subscriptions, and balance decreases do not earn rebates.'
              )}
            </li>
          </ol>
        </div>
      </CardContent>
    </Card>
  )
}
