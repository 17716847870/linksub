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
import {
  Activity,
  BarChart3,
  BrainCircuit,
  Globe,
  Box,
  Clapperboard,
  ClipboardList,
  Compass,
  CreditCard,
  Database,
  FileText,
  Gift,
  FlaskConical,
  Key,
  LayoutDashboard,
  Link2,
  ListTodo,
  MessageSquare,
  MessageSquareText,
  PlugZap,
  Radio,
  Rocket,
  ServerCog,
  Settings,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Ticket,
  User,
  Users,
  Wallet,
} from 'lucide-react'
import { useTranslation } from 'react-i18next'

import type {
  NavLink,
  SidebarBadges,
  SidebarData,
} from '@/components/layout/types'
import {
  parseCustomNavigation,
  type CustomNavigationEntry,
} from '@/features/custom-navigation/lib/config'
import { useStatus } from '@/hooks/use-status'
import { ROLE } from '@/lib/roles'

function toCustomSidebarItem(entry: CustomNavigationEntry): NavLink {
  if (entry.target === 'internal') {
    return {
      id: `custom:${entry.id}`,
      title: entry.name,
      url: entry.url,
      icon: Link2,
      ignoreModuleConfig: true,
    }
  }
  return {
    id: `custom:${entry.id}`,
    title: entry.name,
    url: `/custom/${entry.id}`,
    externalUrl: entry.url,
    icon: Globe,
    ignoreModuleConfig: true,
  }
}

/**
 * Root navigation groups for the application sidebar.
 *
 * These are shown when the URL does not match any nested sidebar view
 * registered in `layout/lib/sidebar-view-registry.ts`.
 */
export function useSidebarData(badges: SidebarBadges = {}): SidebarData {
  const { t } = useTranslation()
  const { status } = useStatus()
  const customNavigation = parseCustomNavigation(status?.CustomNavigation)

  return {
    navGroups: [
      {
        id: 'chat',
        title: t('Chat'),
        items: [
          {
            title: t('Playground'),
            url: '/playground',
            icon: FlaskConical,
          },
          {
            title: t('Studio'),
            url: '/studio',
            icon: Clapperboard,
          },
          {
            title: t('Video Plaza'),
            url: '/video-plaza',
            icon: Compass,
          },
          {
            title: t('IQ Check'),
            url: '/iq-check',
            icon: BrainCircuit,
          },
          {
            title: t('Chat'),
            icon: MessageSquare,
            type: 'chat-presets',
          },
        ],
      },
      {
        id: 'general',
        title: t('General'),
        items: [
          {
            title: t('Overview'),
            url: '/dashboard/overview',
            icon: Activity,
          },
          {
            title: t('Dashboard'),
            url: '/dashboard/models',
            icon: LayoutDashboard,
          },
          {
            title: t('API Keys'),
            url: '/keys',
            icon: Key,
          },
          {
            title: t('Usage Logs'),
            url: '/usage-logs/common',
            icon: FileText,
          },
          {
            title: t('Audit Logs'),
            url: '/usage-logs/audit',
            icon: ClipboardList,
          },
          {
            title: t('Task Logs'),
            url: '/usage-logs/task',
            activeUrls: ['/usage-logs/drawing'],
            configUrls: ['/usage-logs/drawing', '/usage-logs/task'],
            icon: ListTodo,
          },
          ...customNavigation
            .filter((entry) => (entry.group ?? 'general') === 'general')
            .map(toCustomSidebarItem),
        ],
      },
      {
        id: 'personal',
        title: t('Personal'),
        items: [
          {
            title: t('Wallet'),
            url: '/wallet',
            icon: Wallet,
          },
          {
            title: t('Referral Rewards'),
            url: '/referrals',
            icon: Gift,
          },
          {
            title: t('Profile'),
            url: '/profile',
            icon: User,
          },
          {
            title: t('Security & Access'),
            url: '/security',
            icon: ShieldCheck,
          },
          ...customNavigation
            .filter((entry) => entry.group === 'personal')
            .map(toCustomSidebarItem),
        ],
      },
      {
        id: 'admin',
        title: t('Admin'),
        items: [
          {
            title: t('Operations Dashboard'),
            url: '/admin-dashboard',
            icon: BarChart3,
          },
          {
            title: t('Channels'),
            url: '/channels',
            icon: Radio,
          },
          {
            title: t('Dynamic Protection'),
            url: '/channel-protection',
            icon: ShieldAlert,
          },
          {
            title: t('Models'),
            url: '/models/metadata',
            icon: Box,
          },
          {
            title: t('Users'),
            url: '/users',
            icon: Users,
          },
          {
            title: t('Chat Records'),
            url: '/chat-records',
            icon: MessageSquareText,
          },
          {
            title: t('Rawdata Storage'),
            url: '/rawdata-storage',
            icon: Database,
          },
          {
            title: t('Redemption Codes'),
            url: '/redemption-codes',
            icon: Ticket,
          },
          {
            title: t('Top-up Campaigns'),
            url: '/topup-campaigns',
            icon: Sparkles,
          },
          {
            title: t('Subscriptions'),
            url: '/subscriptions',
            icon: CreditCard,
          },
          {
            title: t('Referral Rebates'),
            url: '/referral-rebates',
            icon: Gift,
          },
          {
            title: t('System Info'),
            url: '/system-info',
            icon: ServerCog,
            requiredRole: ROLE.SUPER_ADMIN,
          },
          {
            title: t('Release Center'),
            url: '/release-center',
            icon: Rocket,
            requiredRole: ROLE.SUPER_ADMIN,
          },
          {
            title: t('Task Plugins'),
            url: '/task-plugins',
            icon: PlugZap,
            requiredRole: ROLE.SUPER_ADMIN,
          },
          {
            title: t('System Settings'),
            url: '/system-settings/site',
            activeUrls: ['/system-settings'],
            icon: Settings,
            requiredRole: ROLE.SUPER_ADMIN,
            // Model pricing lives in System Settings.
            badge: badges.modelPricing,
          },
        ],
      },
    ],
  }
}
