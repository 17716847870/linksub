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
import { getCoreRowModel, useReactTable } from '@tanstack/react-table'
import { render, screen } from '@testing-library/react'
import { afterEach, expect, it } from 'vitest'

import { PageFooterProvider } from '@/components/layout/components/page-footer'
import { ThemeCustomizationProvider } from '@/context/theme-customization-provider'
import { THEME_STORAGE_KEYS } from '@/lib/theme-storage'

import { DataTablePage } from '../../layout/data-table-page'
import { DataTableView } from '../data-table-view'

function PinnedTable() {
  const table = useReactTable({
    data: [{ action: 'Edit' }],
    columns: [{ accessorKey: 'action', header: () => 'Actions' }],
    getCoreRowModel: getCoreRowModel(),
  })
  return (
    <DataTableView
      table={table}
      splitHeader
      pinnedColumns={[{ columnId: 'action', side: 'right' }]}
    />
  )
}

it('keeps the console header above pinned actions when the table scrolls', () => {
  render(<PinnedTable />)

  const header = screen.getByRole('columnheader', { name: 'Actions' })
  expect(header.closest('thead')).toHaveClass('sticky', 'console-theme:z-20')
  expect(screen.getByRole('cell', { name: 'Edit' })).toHaveClass(
    'sticky',
    'z-10'
  )
})

function PaginatedTable() {
  const columns = [{ accessorKey: 'name', header: () => 'Name' }]
  const table = useReactTable({
    data: [{ name: 'Example' }],
    columns,
    getCoreRowModel: getCoreRowModel(),
  })
  return (
    <DataTablePage
      table={table}
      columns={columns}
      hideMobile
      compactPagination
    />
  )
}

afterEach(() => {
  localStorage.removeItem(THEME_STORAGE_KEYS.preset)
  document.body.removeAttribute('data-theme-preset')
})

it.each(['liquid-glass', 'default'])(
  'renders a single pager in the table panel for glass or the page footer for tech (%s)',
  (preset) => {
    localStorage.setItem(THEME_STORAGE_KEYS.preset, preset)
    const footer = document.createElement('div')
    document.body.append(footer)
    try {
      const { container } = render(
        <ThemeCustomizationProvider>
          <PageFooterProvider container={footer}>
            <PaginatedTable />
          </PageFooterProvider>
        </ThemeCustomizationProvider>
      )
      const pager = screen.getByRole('navigation')
      expect(preset === 'liquid-glass' ? container : footer).toContainElement(
        pager
      )
    } finally {
      footer.remove()
    }
  }
)
