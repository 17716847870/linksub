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
  AlertTriangle,
  CheckCircle2,
  Download,
  FileKey2,
  KeyRound,
  Loader2,
  Lock,
  ShieldCheck,
  Upload,
} from 'lucide-react'
import { useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { CopyButton } from '@/components/copy-button'
import { SectionPageLayout } from '@/components/layout'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card'
import { handleServerError } from '@/lib/handle-server-error'
import { requireServerSuccess } from '@/lib/server-error-message'

import {
  createChatVaultChallenge,
  setupChatVault,
  unlockChatVault,
} from '../api'
import {
  downloadLocalVaultKeyFile,
  formatShortFingerprint,
  generateLocalVaultKeyFile,
  parseLocalVaultKeyFile,
  signVaultChallenge,
  type LoadedLocalVaultKey,
  type LocalChatVaultKeyFile,
} from '../lib/vault-crypto'
import type { ChatVaultStatus } from '../types'

interface ChatVaultGateProps {
  status: ChatVaultStatus
  onUnlocked: (
    vaultKey: LoadedLocalVaultKey,
    nextStatus: ChatVaultStatus
  ) => void
}

export function ChatVaultGate({ status, onUnlocked }: ChatVaultGateProps) {
  const { t } = useTranslation()
  const fileInputRef = useRef<HTMLInputElement>(null)

  const [generatedKey, setGeneratedKey] = useState<{
    keyFile: LocalChatVaultKeyFile
    fileName: string
  } | null>(null)
  const [isGenerating, setIsGenerating] = useState(false)
  const [isVerifying, setIsVerifying] = useState(false)
  const [localError, setLocalError] = useState<string | null>(null)

  const handleGenerateKey = async () => {
    setLocalError(null)
    setIsGenerating(true)
    try {
      const created = await generateLocalVaultKeyFile()
      downloadLocalVaultKeyFile(created.keyFile, created.fileName)
      setGeneratedKey(created)
      toast.success(
        t('Local private key file downloaded. Keep it safe on your computer.')
      )
    } catch (error) {
      const message =
        error instanceof Error
          ? error.message
          : t('Failed to generate local private key')
      setLocalError(message)
      toast.error(message)
    } finally {
      setIsGenerating(false)
    }
  }

  const handleSetupWithFile = async (file: File) => {
    setLocalError(null)
    setIsVerifying(true)
    try {
      const rawText = await file.text()
      const loaded = await parseLocalVaultKeyFile(rawText, file.name)

      if (
        generatedKey &&
        loaded.fingerprint !== generatedKey.keyFile.fingerprint
      ) {
        throw new Error(
          t(
            'Selected key file does not match the key you just generated. Please select {{fileName}}.',
            { fileName: generatedKey.fileName }
          )
        )
      }

      const challengeRes = requireServerSuccess(
        await createChatVaultChallenge({
          purpose: 'setup',
          setup_context: {
            sign_public_key: loaded.signPublicKeyPem,
            encrypt_public_key: loaded.encryptPublicKeyPem,
          },
        })
      )

      const signature = await signVaultChallenge(loaded.signPrivateKey, {
        purpose: 'setup',
        userId: challengeRes.data.user_id,
        sessionId: challengeRes.data.session_id,
        challenge: challengeRes.data.challenge,
        contextHash: challengeRes.data.context_hash,
      })

      const setupRes = requireServerSuccess(
        await setupChatVault({
          sign_public_key: loaded.signPublicKeyPem,
          encrypt_public_key: loaded.encryptPublicKeyPem,
          flow_token: challengeRes.data.flow_token,
          signature,
        })
      )

      setGeneratedKey(null)
      toast.success(
        t('Chat records encryption key activated and vault unlocked.')
      )
      onUnlocked(loaded, setupRes.data)
    } catch (error) {
      const message =
        error instanceof Error
          ? error.message
          : t('Private key verification failed')
      setLocalError(message)
      handleServerError(error, t('Private key verification failed'))
    } finally {
      setIsVerifying(false)
      if (fileInputRef.current) {
        fileInputRef.current.value = ''
      }
    }
  }

  const handleUnlockWithFile = async (file: File) => {
    setLocalError(null)
    setIsVerifying(true)
    try {
      const rawText = await file.text()
      const loaded = await parseLocalVaultKeyFile(rawText, file.name)

      if (
        status.fingerprint &&
        loaded.fingerprint !== status.fingerprint.toLowerCase()
      ) {
        throw new Error(
          t(
            'This private key file does not match the fingerprint configured on this server.'
          )
        )
      }

      const challengeRes = requireServerSuccess(
        await createChatVaultChallenge({ purpose: 'unlock' })
      )

      const signature = await signVaultChallenge(loaded.signPrivateKey, {
        purpose: 'unlock',
        userId: challengeRes.data.user_id,
        sessionId: challengeRes.data.session_id,
        challenge: challengeRes.data.challenge,
        contextHash: challengeRes.data.context_hash,
      })

      const unlockRes = requireServerSuccess(
        await unlockChatVault({
          flow_token: challengeRes.data.flow_token,
          signature,
        })
      )

      toast.success(t('Chat records vault unlocked.'))
      onUnlocked(loaded, unlockRes.data)
    } catch (error) {
      const message =
        error instanceof Error
          ? error.message
          : t('Private key verification failed')
      setLocalError(message)
      handleServerError(error, t('Private key verification failed'))
    } finally {
      setIsVerifying(false)
      if (fileInputRef.current) {
        fileInputRef.current.value = ''
      }
    }
  }

  const handleFileChange = (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0]
    if (!file) {
      return
    }
    if (status.configured) {
      void handleUnlockWithFile(file)
    } else {
      void handleSetupWithFile(file)
    }
  }

  return (
    <SectionPageLayout>
      <SectionPageLayout.Title>{t('Chat Records')}</SectionPageLayout.Title>
      <SectionPageLayout.Content>
        <div className='mx-auto flex w-full max-w-2xl flex-col gap-4 py-6'>
          <input
            ref={fileInputRef}
            type='file'
            accept='.json,application/json'
            className='hidden'
            aria-label={t('Select Local Private Key File')}
            onChange={handleFileChange}
          />

          {!status.configured ? (
            <Card>
              <CardHeader>
                <div className='flex items-center gap-2.5'>
                  <div className='bg-primary/10 text-primary flex size-10 items-center justify-center rounded-lg'>
                    <ShieldCheck className='size-5' aria-hidden='true' />
                  </div>
                  <div>
                    <CardTitle>
                      {t('Initialize End-to-End Encryption Key')}
                    </CardTitle>
                    <CardDescription>
                      {t(
                        'Generate a local private key on your computer before recording or viewing any user conversations.'
                      )}
                    </CardDescription>
                  </div>
                </div>
              </CardHeader>
              <CardContent className='space-y-5'>
                <Alert variant='destructive'>
                  <AlertTriangle className='size-4' />
                  <AlertTitle>
                    {t('Private key is stored ONLY on your computer')}
                  </AlertTitle>
                  <AlertDescription>
                    {t(
                      'The server only stores your public key to encrypt conversations in the database. If you lose the downloaded private key file, encrypted chat records can never be decrypted or recovered.'
                    )}
                  </AlertDescription>
                </Alert>

                {/* Step 1: Generate & Download */}
                <div className='rounded-lg border p-4'>
                  <div className='flex items-start justify-between gap-3'>
                    <div className='space-y-1'>
                      <div className='flex items-center gap-2 text-sm font-semibold'>
                        <span className='bg-primary text-primary-foreground flex size-5 items-center justify-center rounded-full text-xs'>
                          1
                        </span>
                        <span>
                          {t('Generate and download local private key file')}
                        </span>
                        {generatedKey && (
                          <CheckCircle2
                            className='size-4 text-emerald-600'
                            aria-hidden='true'
                          />
                        )}
                      </div>
                      <p className='text-muted-foreground pl-7 text-xs'>
                        {t(
                          'Creates an ECDSA P-256 signing key and an ECDH P-256 decryption key locally in your browser.'
                        )}
                      </p>
                    </div>
                    <Button
                      type='button'
                      size='sm'
                      variant={generatedKey ? 'outline' : 'default'}
                      disabled={isGenerating || isVerifying}
                      onClick={() => {
                        void handleGenerateKey()
                      }}
                    >
                      {isGenerating ? (
                        <Loader2 className='size-4 animate-spin' />
                      ) : (
                        <KeyRound className='size-4' />
                      )}
                      {generatedKey
                        ? t('Regenerate Key')
                        : t('Generate & Download Key')}
                    </Button>
                  </div>

                  {generatedKey && (
                    <div className='bg-muted/40 mt-3 ml-7 space-y-2 rounded-md border px-3 py-2.5 text-xs'>
                      <div className='flex flex-wrap items-center justify-between gap-2'>
                        <span className='font-mono font-medium'>
                          {generatedKey.fileName}
                        </span>
                        <Button
                          type='button'
                          variant='ghost'
                          size='sm'
                          className='h-7 px-2 text-xs'
                          onClick={() =>
                            downloadLocalVaultKeyFile(
                              generatedKey.keyFile,
                              generatedKey.fileName
                            )
                          }
                        >
                          <Download className='size-3.5' />
                          {t('Download Again')}
                        </Button>
                      </div>
                      <div className='text-muted-foreground flex items-center gap-1.5'>
                        <span>{t('Key Fingerprint')}:</span>
                        <code className='text-foreground font-mono'>
                          {formatShortFingerprint(
                            generatedKey.keyFile.fingerprint
                          )}
                        </code>
                        <CopyButton
                          value={generatedKey.keyFile.fingerprint}
                          size='icon'
                          className='size-6'
                          iconClassName='size-3'
                        />
                      </div>
                    </div>
                  )}
                </div>

                {/* Step 2: Re-select saved file to prove possession & activate */}
                <div className='rounded-lg border p-4'>
                  <div className='flex items-start justify-between gap-3'>
                    <div className='space-y-1'>
                      <div className='flex items-center gap-2 text-sm font-semibold'>
                        <span className='bg-primary text-primary-foreground flex size-5 items-center justify-center rounded-full text-xs'>
                          2
                        </span>
                        <span>
                          {t(
                            'Select the downloaded private key file to activate'
                          )}
                        </span>
                      </div>
                      <p className='text-muted-foreground pl-7 text-xs'>
                        {t(
                          'Confirm that the key file is saved on your computer and sign a one-time verification challenge to register the public key.'
                        )}
                      </p>
                    </div>
                    <Button
                      type='button'
                      size='sm'
                      disabled={!generatedKey || isVerifying || isGenerating}
                      onClick={() => fileInputRef.current?.click()}
                    >
                      {isVerifying ? (
                        <Loader2 className='size-4 animate-spin' />
                      ) : (
                        <Upload className='size-4' />
                      )}
                      {t('Verify & Activate')}
                    </Button>
                  </div>
                </div>

                {localError && (
                  <Alert variant='destructive'>
                    <AlertTriangle className='size-4' />
                    <AlertDescription>{localError}</AlertDescription>
                  </Alert>
                )}
              </CardContent>
            </Card>
          ) : (
            <Card>
              <CardHeader>
                <div className='flex items-center gap-2.5'>
                  <div className='bg-primary/10 text-primary flex size-10 items-center justify-center rounded-lg'>
                    <Lock className='size-5' aria-hidden='true' />
                  </div>
                  <div>
                    <CardTitle>{t('Chat Records Vault Locked')}</CardTitle>
                    <CardDescription>
                      {t(
                        'Select your local private key file to verify access and decrypt chat records in your browser.'
                      )}
                    </CardDescription>
                  </div>
                </div>
              </CardHeader>
              <CardContent className='space-y-4'>
                <div className='bg-muted/40 flex flex-wrap items-center justify-between gap-2 rounded-lg border px-3.5 py-2.5 text-xs'>
                  <div className='flex items-center gap-2'>
                    <FileKey2
                      className='text-muted-foreground size-4 shrink-0'
                      aria-hidden='true'
                    />
                    <span className='text-muted-foreground'>
                      {t('Required Key Fingerprint')}:
                    </span>
                    <code className='font-mono font-medium'>
                      {formatShortFingerprint(status.fingerprint)}
                    </code>
                  </div>
                  <CopyButton
                    value={status.fingerprint}
                    size='icon'
                    className='size-6'
                    iconClassName='size-3'
                  />
                </div>

                <div className='bg-muted/20 flex flex-col items-center justify-center gap-3 rounded-lg border border-dashed px-6 py-8 text-center'>
                  <KeyRound
                    className='text-muted-foreground size-8'
                    aria-hidden='true'
                  />
                  <div className='space-y-1'>
                    <p className='text-sm font-medium'>
                      {t('Verify with your local private key file (.json)')}
                    </p>
                    <p className='text-muted-foreground text-xs'>
                      {t(
                        'The private key stays in browser memory only and is never uploaded to the server or saved in browser storage.'
                      )}
                    </p>
                  </div>
                  <Button
                    type='button'
                    disabled={isVerifying}
                    onClick={() => fileInputRef.current?.click()}
                  >
                    {isVerifying ? (
                      <Loader2 className='size-4 animate-spin' />
                    ) : (
                      <Upload className='size-4' />
                    )}
                    {isVerifying
                      ? t('Verifying Private Key...')
                      : t('Select Local Private Key File')}
                  </Button>
                </div>

                {localError && (
                  <Alert variant='destructive'>
                    <AlertTriangle className='size-4' />
                    <AlertDescription>{localError}</AlertDescription>
                  </Alert>
                )}
              </CardContent>
            </Card>
          )}
        </div>
      </SectionPageLayout.Content>
    </SectionPageLayout>
  )
}
