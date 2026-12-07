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
import { createFileRoute, redirect } from '@tanstack/react-router'

import { Main } from '@/components/layout'
import { Studio } from '@/features/studio'
import type { StudioKind } from '@/features/studio/types'
import { isSidebarModuleEnabled } from '@/lib/nav-modules'

type StudioSearchParams = {
  prompt?: string
  model?: string
  kind?: StudioKind
}

export const Route = createFileRoute('/_authenticated/studio/')({
  validateSearch: (search: Record<string, unknown>): StudioSearchParams => {
    const prompt =
      typeof search.prompt === 'string' && search.prompt.trim()
        ? search.prompt
        : undefined
    const model =
      typeof search.model === 'string' && search.model.trim()
        ? search.model
        : undefined
    const kind: StudioKind | undefined =
      search.kind === 'video' || search.kind === 'image'
        ? search.kind
        : undefined
    return { prompt, model, kind }
  },
  beforeLoad: () => {
    if (!isSidebarModuleEnabled('chat', 'studio')) {
      throw redirect({ to: '/dashboard' })
    }
  },
  component: StudioPage,
})

function StudioPage() {
  const search = Route.useSearch()
  return (
    <Main className='p-0'>
      <Studio
        initialKind={search.kind}
        initialModel={search.model}
        initialPrompt={search.prompt}
      />
    </Main>
  )
}
