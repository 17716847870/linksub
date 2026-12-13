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
import { Loader2, Search } from 'lucide-react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { Dialog } from '@/components/dialog'
import { StatusBadge } from '@/components/status-badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Skeleton } from '@/components/ui/skeleton'
import { Switch } from '@/components/ui/switch'
import { getUsers, searchUsers } from '@/features/users/api'
import { handleServerError } from '@/lib/handle-server-error'
import {
  createServerError,
  requireServerSuccess,
} from '@/lib/server-error-message'

import { chatRecordsQueryKeys, setChatRecordTarget } from '../api'
import type { ChatRecordTargetSummary } from '../types'

interface ManageTargetsDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  targets: ChatRecordTargetSummary[]
}

export function ManageTargetsDialog(props: ManageTargetsDialogProps) {
  const { t } = useTranslation()
  const queryClient = useQueryClient()
  const [keyword, setKeyword] = useState('')
  const [togglingUserId, setTogglingUserId] = useState<number | null>(null)

  const enabledIds = new Set(props.targets.map((item) => item.user_id))

  const usersQuery = useQuery({
    queryKey: ['chat-records-user-picker', keyword.trim()],
    queryFn: async () => {
      const trimmed = keyword.trim()
      if (trimmed) {
        const res = requireServerSuccess(
          await searchUsers({ keyword: trimmed, p: 1, page_size: 30 })
        )
        return res.data.items
      }
      const res = requireServerSuccess(await getUsers({ p: 1, page_size: 30 }))
      return res.data.items
    },
    enabled: props.open,
  })

  const handleToggle = async (
    userId: number,
    username: string,
    nextEnabled: boolean
  ) => {
    setTogglingUserId(userId)
    try {
      const res = await setChatRecordTarget(userId, nextEnabled)
      if (!res.success) {
        throw createServerError(res, t('Failed to update chat recording state'))
      }
      await queryClient.invalidateQueries({
        queryKey: chatRecordsQueryKeys.all,
      })
      toast.success(
        nextEnabled
          ? t('Enabled chat recording for {{username}}', { username })
          : t('Disabled chat recording for {{username}}', { username })
      )
    } catch (error) {
      handleServerError(error, t('Failed to update chat recording state'))
    } finally {
      setTogglingUserId(null)
    }
  }

  return (
    <Dialog
      open={props.open}
      onOpenChange={props.onOpenChange}
      title={t('Manage Recorded Users')}
      description={t(
        'Only users turned on here will have their AI conversations saved. Regular users cannot see this setting.'
      )}
      contentClassName='sm:max-w-xl'
      footer={
        <Button
          type='button'
          variant='outline'
          onClick={() => props.onOpenChange(false)}
        >
          {t('Close')}
        </Button>
      }
    >
      <div className='space-y-3'>
        <div className='relative'>
          <Search
            className='text-muted-foreground pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2'
            aria-hidden='true'
          />
          <Input
            value={keyword}
            onChange={(event) => setKeyword(event.target.value)}
            placeholder={t('Search username, display name, or email...')}
            className='pl-8'
          />
        </div>

        <div className='max-h-80 space-y-2 overflow-y-auto pr-1'>
          {usersQuery.isLoading && (
            <div className='space-y-2'>
              <Skeleton className='h-12 w-full' />
              <Skeleton className='h-12 w-full' />
              <Skeleton className='h-12 w-full' />
            </div>
          )}

          {!usersQuery.isLoading && (usersQuery.data?.length ?? 0) === 0 && (
            <div className='text-muted-foreground py-8 text-center text-sm'>
              {t('No matching users found')}
            </div>
          )}

          {!usersQuery.isLoading &&
            (usersQuery.data ?? []).map((user) => {
              const isEnabled = enabledIds.has(user.id)
              const isBusy = togglingUserId === user.id
              return (
                <div
                  key={user.id}
                  className='bg-card flex items-center justify-between gap-3 rounded-lg border px-3 py-2.5'
                >
                  <div className='min-w-0 flex-1'>
                    <div className='flex flex-wrap items-center gap-1.5'>
                      <span className='truncate text-sm font-medium'>
                        {user.username}
                      </span>
                      <span className='text-muted-foreground font-mono text-xs'>
                        #{user.id}
                      </span>
                      {user.group && (
                        <StatusBadge
                          label={user.group}
                          variant='neutral'
                          size='sm'
                          copyable={false}
                        />
                      )}
                    </div>
                    {user.display_name &&
                      user.display_name !== user.username && (
                        <div className='text-muted-foreground truncate text-xs'>
                          {user.display_name}
                        </div>
                      )}
                  </div>
                  <div className='flex shrink-0 items-center gap-2'>
                    {isBusy && (
                      <Loader2
                        className='text-muted-foreground size-3.5 animate-spin'
                        aria-hidden='true'
                      />
                    )}
                    <Switch
                      checked={isEnabled}
                      disabled={isBusy}
                      aria-label={t('Toggle chat recording for {{username}}', {
                        username: user.username,
                      })}
                      onCheckedChange={(checked) => {
                        void handleToggle(user.id, user.username, checked)
                      }}
                    />
                  </div>
                </div>
              )
            })}
        </div>
      </div>
    </Dialog>
  )
}
