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
import { useEffect, useRef } from 'react'

import { AliyunCaptcha } from '@/components/aliyun-captcha'
import { useStatus } from '@/hooks/use-status'

declare global {
  interface Window {
    turnstile?: {
      render: (element: HTMLElement, options: Record<string, unknown>) => void
    }
  }
}

interface TurnstileProps {
  siteKey: string
  onVerify: (token: string) => void
  onExpire?: () => void
  className?: string
}

function CloudflareTurnstile({
  siteKey,
  onVerify,
  onExpire,
  className,
}: TurnstileProps) {
  const ref = useRef<HTMLDivElement | null>(null)

  useEffect(() => {
    const render = () => {
      if (!ref.current || !window.turnstile) return
      try {
        window.turnstile.render(ref.current, {
          sitekey: siteKey,
          callback: (token: string) => onVerify(token),
          'error-callback': () => {
            if (onExpire) onExpire()
            else onVerify('')
          },
          'expired-callback': () => {
            if (onExpire) onExpire()
            else onVerify('')
          },
        })
      } catch {
        /* empty */
      }
    }

    if (window.turnstile) {
      render()
      return
    }
    const scriptId = 'cf-turnstile'
    if (document.getElementById(scriptId)) return
    const s = document.createElement('script')
    s.id = scriptId
    s.src =
      'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit'
    s.async = true
    s.defer = true
    s.onload = () => render()
    document.head.appendChild(s)
  }, [siteKey, onVerify, onExpire])

  return <div ref={ref} className={className} />
}

// Preserve the existing widget API for login, registration, recovery and check-in.
export function Turnstile(props: TurnstileProps) {
  const { status } = useStatus()
  if (status?.bot_protection_provider === 'aliyun') {
    return (
      <AliyunCaptcha
        sceneId={status.aliyun_captcha_scene_id ?? ''}
        prefix={status.aliyun_captcha_prefix ?? ''}
        region={status.aliyun_captcha_region === 'sgp' ? 'sgp' : 'cn'}
        onVerify={props.onVerify}
        onExpire={props.onExpire}
        className={props.className}
      />
    )
  }
  return <CloudflareTurnstile {...props} />
}
