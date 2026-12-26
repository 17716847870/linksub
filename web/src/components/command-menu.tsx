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
import { useNavigate } from '@tanstack/react-router'
import { ArrowRight, ChevronRight, Laptop, Moon, Sun } from 'lucide-react'
import React from 'react'
import { useTranslation } from 'react-i18next'

import {
  Command,
  CommandDialog,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
  CommandSeparator,
} from '@/components/ui/command'
import { useSearch } from '@/context/search-provider'
import { useThemeCustomization } from '@/context/theme-customization-provider'
import { useTheme } from '@/context/theme-provider'
import { useMobileExternalNavigation } from '@/features/custom-navigation/hooks/use-mobile-external-navigation'
import { toInternalRouterLink } from '@/features/custom-navigation/lib/config'
import { useSidebarView } from '@/hooks/use-sidebar-view'

import { ScrollArea } from './ui/scroll-area'

export function CommandMenu() {
  const { t } = useTranslation()
  const navigate = useNavigate()
  const { setTheme } = useTheme()
  const { supportsColorModes } = useThemeCustomization()
  const { open, setOpen } = useSearch()
  const openExternalInNewTab = useMobileExternalNavigation()
  // Offer the same pages as the sidebar, so search never lists pages the
  // user's role or the sidebar settings hide.
  const { navGroups } = useSidebarView()

  const runCommand = React.useCallback(
    (command: () => unknown) => {
      setOpen(false)
      command()
    },
    [setOpen]
  )

  return (
    <CommandDialog modal open={open} onOpenChange={setOpen}>
      <Command>
        <CommandInput placeholder={t('Type a command or search...')} />
        <CommandList>
          <ScrollArea className='h-72 pe-1'>
            <CommandEmpty>{t('No results found.')}</CommandEmpty>
            {navGroups.map((group) => (
              <CommandGroup key={group.id || group.title} heading={group.title}>
                {group.items.map((navItem) => {
                  if (navItem.url) {
                    const linkTarget =
                      typeof navItem.url === 'string'
                        ? toInternalRouterLink(navItem.url)
                        : {
                            to: navItem.url,
                            search: undefined,
                            hash: undefined,
                          }
                    return (
                      <CommandItem
                        key={navItem.id ?? `${navItem.title}-${navItem.url}`}
                        value={navItem.title}
                        onSelect={() => {
                          runCommand(() => {
                            if (openExternalInNewTab && navItem.externalUrl) {
                              window.open(
                                navItem.externalUrl,
                                '_blank',
                                'noopener,noreferrer'
                              )
                              return
                            }
                            navigate({
                              to: linkTarget.to,
                              search: linkTarget.search as never,
                              hash: linkTarget.hash,
                            })
                          })
                        }}
                      >
                        <div className='flex size-4 items-center justify-center'>
                          <ArrowRight className='text-muted-foreground/80 size-2' />
                        </div>
                        {navItem.title}
                      </CommandItem>
                    )
                  }

                  return navItem.items?.map((subItem) => (
                    <CommandItem
                      key={`${navItem.title}-${subItem.url}`}
                      value={`${navItem.title}-${subItem.url}`}
                      onSelect={() => {
                        runCommand(() => navigate({ to: subItem.url }))
                      }}
                    >
                      <div className='flex size-4 items-center justify-center'>
                        <ArrowRight className='text-muted-foreground/80 size-2' />
                      </div>
                      {navItem.title} <ChevronRight /> {subItem.title}
                    </CommandItem>
                  ))
                })}
              </CommandGroup>
            ))}
            {supportsColorModes && (
              <>
                <CommandSeparator />
                <CommandGroup heading={t('Theme')}>
                  <CommandItem
                    onSelect={() => runCommand(() => setTheme('light'))}
                  >
                    <Sun /> <span>{t('Light')}</span>
                  </CommandItem>
                  <CommandItem
                    onSelect={() => runCommand(() => setTheme('dark'))}
                  >
                    <Moon className='scale-90' />
                    <span>{t('Dark')}</span>
                  </CommandItem>
                  <CommandItem
                    onSelect={() => runCommand(() => setTheme('system'))}
                  >
                    <Laptop />
                    <span>{t('Follow system')}</span>
                  </CommandItem>
                </CommandGroup>
              </>
            )}
          </ScrollArea>
        </CommandList>
      </Command>
    </CommandDialog>
  )
}
