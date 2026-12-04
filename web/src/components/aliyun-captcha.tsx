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
import { useEffect, useEffectEvent, useId, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { Alert, AlertDescription } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'

type CaptchaInstance = {
  hide?: () => void
  show?: () => void
  startTracelessVerification?: () => void
}
type AliyunOptions = {
  SceneId: string
  mode: 'popup'
  element: string
  language: 'cn' | 'tw' | 'en'
  success: (token: string) => void
  fail: () => void
  onError: () => void
  getInstance: (instance: CaptchaInstance) => void
}

declare global {
  interface Window {
    AliyunCaptchaConfig?: { region: 'cn' | 'sgp'; prefix: string }
    initAliyunCaptcha?: (options: AliyunOptions) => void
  }
}

let sdkPromise: Promise<void> | undefined

function loadAliyunCaptcha(): Promise<void> {
  if (window.initAliyunCaptcha) return Promise.resolve()
  if (sdkPromise) return sdkPromise
  sdkPromise = new Promise<void>((resolve, reject) => {
    const script = document.createElement('script')
    script.src =
      'https://o.alicdn.com/captcha-frontend/aliyunCaptcha/AliyunCaptcha.js'
    script.async = true
    const timer = window.setTimeout(() => {
      script.remove()
      sdkPromise = undefined
      reject(new Error('Captcha script timed out'))
    }, 15000)
    script.addEventListener(
      'load',
      () => {
        window.clearTimeout(timer)
        if (window.initAliyunCaptcha) {
          resolve()
        } else {
          script.remove()
          sdkPromise = undefined
          reject(new Error('Captcha SDK unavailable'))
        }
      },
      { once: true }
    )
    script.addEventListener(
      'error',
      () => {
        window.clearTimeout(timer)
        script.remove()
        sdkPromise = undefined
        reject(new Error('Captcha script unavailable'))
      },
      { once: true }
    )
    document.head.appendChild(script)
  })
  return sdkPromise
}

type AliyunCaptchaProps = {
  sceneId: string
  prefix: string
  region: 'cn' | 'sgp'
  onVerify: (token: string) => void
  onExpire?: () => void
  className?: string
}

export function AliyunCaptcha(props: AliyunCaptchaProps) {
  const { t, i18n } = useTranslation()
  const id = useId().replaceAll(/[^a-zA-Z0-9_-]/g, '')
  const elementId = `aliyun-captcha-${id}`
  const buttonId = `${elementId}-button`
  const captchaInstance = useRef<CaptchaInstance | null>(null)
  const [attempt, setAttempt] = useState(0)
  const [state, setState] = useState<
    'loading' | 'ready' | 'verified' | 'error'
  >('loading')
  const onVerify = useEffectEvent((token: string) => props.onVerify(token))
  const onExpire = useEffectEvent(() => {
    if (props.onExpire) props.onExpire()
    else props.onVerify('')
  })
  const lang = i18n.resolvedLanguage || i18n.language
  let language: 'cn' | 'tw' | 'en' = 'en'
  if (lang === 'zh' || lang === 'zhCN' || lang === 'zh-CN') language = 'cn'
  if (lang === 'zhTW' || lang === 'zh-TW') language = 'tw'

  useEffect(() => {
    let active = true
    let instance: CaptchaInstance | undefined
    let readyTimer: number | undefined
    let expiryTimer: number | undefined
    setState('loading')
    onExpire()
    if (!props.sceneId || !props.prefix) {
      setState('error')
      return
    }
    const failInitialization = () => {
      if (!active) return
      active = false
      window.clearTimeout(initializationTimer)
      window.clearTimeout(readyTimer)
      instance?.hide?.()
      onExpire()
      captchaInstance.current = null
      setState('error')
    }
    const initializationTimer = window.setTimeout(failInitialization, 15000)
    window.AliyunCaptchaConfig = { region: props.region, prefix: props.prefix }
    void loadAliyunCaptcha()
      .then(() => {
        if (!active) return
        window.initAliyunCaptcha?.({
          SceneId: props.sceneId,
          mode: 'popup',
          element: `#${elementId}`,
          language,
          getInstance: (value) => {
            if (!active) {
              value.hide?.()
              return
            }
            instance = value
            captchaInstance.current = value
            if (
              typeof value.show !== 'function' &&
              typeof value.startTracelessVerification !== 'function'
            ) {
              failInitialization()
              return
            }
            window.clearTimeout(initializationTimer)
            // Alibaba recommends allowing two seconds for device/resource collection.
            readyTimer = window.setTimeout(() => {
              if (active) setState('ready')
            }, 2000)
          },
          success: (token) => {
            if (!active) return
            window.clearTimeout(readyTimer)
            window.clearTimeout(expiryTimer)
            if (typeof token !== 'string' || !token || token.length > 16384) {
              onExpire()
              setState('error')
              return
            }
            setState('verified')
            onVerify(token)
            // This is a UI expiry only; the server always asks Alibaba to verify
            // the proof, including its provider-enforced expiry and single use.
            expiryTimer = window.setTimeout(() => {
              if (!active) return
              onExpire()
              setAttempt((previous) => previous + 1)
            }, 80000)
          },
          fail: () => {
            if (active) {
              onExpire()
              setState('ready')
            }
          },
          onError: failInitialization,
        })
      })
      .catch(failInitialization)
    return () => {
      active = false
      captchaInstance.current = null
      window.clearTimeout(initializationTimer)
      window.clearTimeout(readyTimer)
      window.clearTimeout(expiryTimer)
      instance?.hide?.()
    }
  }, [
    props.sceneId,
    props.prefix,
    props.region,
    language,
    attempt,
    elementId,
    buttonId,
  ])

  let buttonText = t('Complete human verification')
  if (state === 'loading') buttonText = t('Loading...')
  if (state === 'verified') buttonText = t('Verification completed')

  return (
    <div className={props.className}>
      <div id={elementId} />
      <Button
        id={buttonId}
        type='button'
        variant='outline'
        disabled={state !== 'ready'}
        onClick={() => {
          // React owns the button. Trigger the SDK instance explicitly instead
          // of relying on third-party DOM event bindings surviving re-renders.
          try {
            const instance = captchaInstance.current
            if (
              !instance ||
              (!instance.show && !instance.startTracelessVerification)
            ) {
              throw new Error('Captcha instance unavailable')
            }
            instance.show?.()
            instance.startTracelessVerification?.()
          } catch {
            if (props.onExpire) props.onExpire()
            else props.onVerify('')
            setState('error')
          }
        }}
        aria-describedby={
          state === 'ready' ? `${elementId}-instructions` : undefined
        }
      >
        {buttonText}
      </Button>
      {state === 'ready' && (
        <p
          id={`${elementId}-instructions`}
          className='text-muted-foreground mt-2 text-xs'
        >
          {t('Please complete human verification before continuing')}
        </p>
      )}
      {state === 'error' && (
        <Alert className='mt-2' variant='destructive'>
          <AlertDescription>
            {t('Unable to load human verification. Please retry.')}
          </AlertDescription>
          <Button
            type='button'
            variant='outline'
            size='sm'
            onClick={() => setAttempt((previous) => previous + 1)}
          >
            {t('Retry')}
          </Button>
        </Alert>
      )}
    </div>
  )
}
