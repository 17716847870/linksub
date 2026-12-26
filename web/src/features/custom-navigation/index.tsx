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
import { Navigate } from '@tanstack/react-router'
import { ExternalLink, Globe } from 'lucide-react'
import { useEffect, useRef } from 'react'
import { useTranslation } from 'react-i18next'

import { EmptyState } from '@/components/empty-state'
import { ErrorState } from '@/components/error-state'
import { LoadingState } from '@/components/loading-state'
import { Button } from '@/components/ui/button'
import { useStatus } from '@/hooks/use-status'

import { useMobileExternalNavigation } from './hooks/use-mobile-external-navigation'
import {
  isSelfCustomNavigationUrl,
  parseCustomNavigation,
  toInternalRouterLink,
} from './lib/config'

export function CustomNavigationPage(props: { navigationId: string }) {
  const { t } = useTranslation()
  const { status, loading, error } = useStatus()
  const openInNewTab = useMobileExternalNavigation()
  const openedUrlRef = useRef<string | null>(null)
  const entry = parseCustomNavigation(status?.CustomNavigation).find(
    (item) => item.id === props.navigationId
  )
  const externalUrl =
    entry && entry.target !== 'internal' ? entry.url : undefined

  useEffect(() => {
    if (!openInNewTab || !externalUrl) {
      openedUrlRef.current = null
      return
    }
    if (openedUrlRef.current === externalUrl) return
    openedUrlRef.current = externalUrl
    window.open(externalUrl, '_blank', 'noopener,noreferrer')
  }, [openInNewTab, externalUrl])

  if (loading) return <LoadingState />
  if (error && !status) return <ErrorState />
  if (
    !entry ||
    (entry.target === 'internal' &&
      isSelfCustomNavigationUrl(entry.url, entry.id))
  ) {
    return (
      <EmptyState
        icon={Globe}
        title={t('Navigation page not found')}
        description={t(
          'This navigation page does not exist or has been removed.'
        )}
      />
    )
  }

  if (entry.target === 'internal') {
    const linkTarget = toInternalRouterLink(entry.url)
    return (
      <Navigate
        to={linkTarget.to}
        search={linkTarget.search as never}
        hash={linkTarget.hash}
        replace
      />
    )
  }

  if (openInNewTab) {
    return (
      <main id='main' className='flex h-full min-h-0 flex-col justify-center'>
        <EmptyState
          icon={ExternalLink}
          title={entry.name}
          description={t(
            'External pages open in a new tab on mobile devices. Tap below if it did not open automatically.'
          )}
          action={
            <Button
              nativeButton={false}
              render={
                <a
                  role='link'
                  href={entry.url}
                  target='_blank'
                  rel='noopener noreferrer'
                />
              }
            >
              <ExternalLink aria-hidden='true' />
              {t('Open in new tab')}
            </Button>
          }
        />
      </main>
    )
  }

  // External apps need their own origin for module scripts and browser storage.
  // Never combine scripts and same-origin access for pages on the console origin.
  const sandbox = [
    'allow-scripts',
    'allow-forms',
    'allow-popups',
    'allow-downloads',
  ]
  if (new URL(entry.url).origin !== window.location.origin) {
    sandbox.push('allow-same-origin')
  }

  return (
    <main id='main' className='flex h-full min-h-0 flex-col'>
      <div className='flex min-w-0 items-center justify-between gap-3 border-b px-4 py-2'>
        <h1 className='truncate text-sm font-medium'>{entry.name}</h1>
        <Button
          variant='outline'
          size='sm'
          nativeButton={false}
          render={
            <a
              role='link'
              href={entry.url}
              target='_blank'
              rel='noopener noreferrer'
            />
          }
        >
          <ExternalLink aria-hidden='true' />
          {t('Open in new tab')}
        </Button>
      </div>
      <iframe
        key={`${entry.id}:${entry.url}`}
        src={entry.url}
        title={entry.name}
        className='min-h-0 w-full flex-1 border-0'
        referrerPolicy='no-referrer'
        sandbox={sandbox.join(' ')}
      />
    </main>
  )
}
