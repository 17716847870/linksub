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
import { useMediaQuery } from '@/hooks/use-media-query'

const MOBILE_VIEWPORT_QUERY = '(max-width: 767px)'
const MOBILE_USER_AGENT_PATTERN =
  /Android|webOS|iPhone|iPod|BlackBerry|IEMobile|Opera Mini|Mobile/i

function isMobileUserAgent(): boolean {
  if (typeof navigator === 'undefined') return false
  const nav = navigator as Navigator & {
    userAgentData?: { mobile?: boolean }
  }
  if (nav.userAgentData?.mobile === true) {
    return true
  }
  return MOBILE_USER_AGENT_PATTERN.test(navigator.userAgent)
}

export function useMobileExternalNavigation(): boolean {
  const isMobileViewport = useMediaQuery(MOBILE_VIEWPORT_QUERY)
  return isMobileViewport || isMobileUserAgent()
}
