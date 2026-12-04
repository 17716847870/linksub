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
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  AlertTriangle,
  CheckCircle2,
  DatabaseBackup,
  Eye,
  EyeOff,
  GitBranch,
  History,
  Play,
  RefreshCw,
  Rocket,
  RotateCcw,
  ShieldAlert,
  ShieldCheck,
  Terminal,
  Trash2,
} from 'lucide-react'
import { useEffect, useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { ConfirmDialog } from '@/components/confirm-dialog'
import { ErrorState } from '@/components/error-state'
import { SectionPageLayout } from '@/components/layout'
import { LoadingState } from '@/components/loading-state'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card'
import { Checkbox } from '@/components/ui/checkbox'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { toIntlLocale } from '@/i18n/languages'
import { formatNumber, formatTimestampToDate } from '@/lib/format'
import { cn } from '@/lib/utils'

import {
  getReleaseCenterStatus,
  getReleaseJob,
  revealReleaseCenterToken,
  runReleasePreflight,
  saveReleaseCenterConfig,
  setReleaseMaintenance,
  startReleaseDeploy,
  startReleaseRollback,
  triggerReleaseBackup,
  type GitAuthMode,
  type PreflightResult,
  type ReleaseCenterConfig,
  type ReleaseCenterStatus,
  type ReleaseJobInfo,
} from './api'

function formatBytes(bytes: number, locale: string): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B'
  if (bytes < 1024) return `${formatNumber(bytes, locale)} B`
  if (bytes < 1024 * 1024) {
    return `${formatNumber(Number((bytes / 1024).toFixed(1)), locale)} KB`
  }
  return `${formatNumber(Number((bytes / (1024 * 1024)).toFixed(2)), locale)} MB`
}

function getErrorMessage(error: unknown, fallback: string): string {
  if (error instanceof Error && error.message) return error.message
  return fallback
}

function GitConfigCard(props: {
  config: ReleaseCenterConfig
  originUrl: string
  onSaved: () => void
}) {
  const { t } = useTranslation()
  const [repoUrl, setRepoUrl] = useState(props.config.repo_url)
  const [branch, setBranch] = useState(props.config.branch || 'main')
  const [authMode, setAuthMode] = useState<GitAuthMode>(props.config.auth_mode)
  const [username, setUsername] = useState(
    props.config.username || 'x-access-token'
  )
  const [tokenInput, setTokenInput] = useState('')
  const [revealedToken, setRevealedToken] = useState<string | null>(null)

  useEffect(() => {
    setRepoUrl(props.config.repo_url || props.originUrl || '')
    setBranch(props.config.branch || 'main')
    setAuthMode(props.config.auth_mode)
    setUsername(props.config.username || 'x-access-token')
  }, [props.config, props.originUrl])

  const saveMutation = useMutation({
    mutationFn: saveReleaseCenterConfig,
    onSuccess: () => {
      setTokenInput('')
      setRevealedToken(null)
      toast.success(t('Git repository configuration saved'))
      props.onSaved()
    },
    onError: (error) => {
      toast.error(
        getErrorMessage(error, t('Failed to save repository configuration'))
      )
    },
  })

  const revealMutation = useMutation({
    mutationFn: revealReleaseCenterToken,
    onSuccess: (token) => {
      setRevealedToken(token)
    },
    onError: (error) => {
      toast.error(getErrorMessage(error, t('Failed to reveal saved token')))
    },
  })

  const handleSubmit = (event: FormEvent) => {
    event.preventDefault()
    saveMutation.mutate({
      repo_url: repoUrl.trim(),
      branch: branch.trim() || 'main',
      auth_mode: authMode,
      username: username.trim() || 'x-access-token',
      ...(tokenInput.trim() ? { token: tokenInput.trim() } : {}),
    })
  }

  const handleClearToken = () => {
    saveMutation.mutate({
      repo_url: repoUrl.trim(),
      branch: branch.trim() || 'main',
      auth_mode: authMode,
      username: username.trim() || 'x-access-token',
      clear_token: true,
    })
  }

  return (
    <Card className='h-full'>
      <CardHeader className='flex flex-row items-start justify-between gap-2'>
        <div className='space-y-1'>
          <CardTitle>{t('Git repository and authentication')}</CardTitle>
          <CardDescription>
            {t(
              'Switch repository URL or branch anytime. Access tokens are encrypted in the database and passed ephemerally without modifying .git/config or logs.'
            )}
          </CardDescription>
        </div>
        {props.config.has_token && (
          <Badge variant='secondary' className='text-success shrink-0'>
            {t('Token encrypted & saved')}
          </Badge>
        )}
      </CardHeader>
      <CardContent>
        <form onSubmit={handleSubmit} className='space-y-4'>
          <div className='space-y-1.5'>
            <Label htmlFor='release-repo-url'>
              {t('Git repository URL (HTTPS or SSH)')}
            </Label>
            <Input
              id='release-repo-url'
              value={repoUrl}
              onChange={(event) => setRepoUrl(event.target.value)}
              placeholder='https://github.com/org/new-api.git'
            />
            {props.originUrl && (
              <p className='text-muted-foreground text-xs break-all'>
                {t('Server current origin: {{url}}', { url: props.originUrl })}
              </p>
            )}
          </div>

          <div className='space-y-1.5'>
            <Label htmlFor='release-branch'>{t('Release branch')}</Label>
            <Input
              id='release-branch'
              value={branch}
              onChange={(event) => setBranch(event.target.value)}
              placeholder='main'
            />
          </div>

          <div className='space-y-2'>
            <Label>{t('Repository authentication')}</Label>
            <div className='grid grid-cols-1 gap-2 sm:grid-cols-2'>
              <button
                type='button'
                onClick={() => setAuthMode('public_or_ssh')}
                className={cn(
                  'flex items-center gap-2 rounded-lg border p-3 text-left text-sm transition-colors',
                  authMode === 'public_or_ssh'
                    ? 'border-primary bg-primary/5 font-medium'
                    : 'border-border hover:bg-muted/40 text-muted-foreground'
                )}
              >
                <span
                  className={cn(
                    'size-3.5 shrink-0 rounded-full border-2',
                    authMode === 'public_or_ssh'
                      ? 'border-primary bg-primary'
                      : 'border-muted-foreground/50'
                  )}
                />
                <span>{t('Public repo / Host SSH key')}</span>
              </button>
              <button
                type='button'
                onClick={() => setAuthMode('https_pat')}
                className={cn(
                  'flex items-center gap-2 rounded-lg border p-3 text-left text-sm transition-colors',
                  authMode === 'https_pat'
                    ? 'border-primary bg-primary/5 font-medium'
                    : 'border-border hover:bg-muted/40 text-muted-foreground'
                )}
              >
                <span
                  className={cn(
                    'size-3.5 shrink-0 rounded-full border-2',
                    authMode === 'https_pat'
                      ? 'border-primary bg-primary'
                      : 'border-muted-foreground/50'
                  )}
                />
                <span>{t('HTTPS private repo token (PAT)')}</span>
              </button>
            </div>
          </div>

          {authMode === 'https_pat' && (
            <div className='space-y-4 rounded-lg border p-3'>
              <div className='space-y-1.5'>
                <Label htmlFor='release-git-username'>
                  {t('HTTPS username (GitHub PAT defaults to x-access-token)')}
                </Label>
                <Input
                  id='release-git-username'
                  value={username}
                  onChange={(event) => setUsername(event.target.value)}
                  placeholder='x-access-token'
                />
              </div>

              <div className='space-y-1.5'>
                <div className='flex flex-wrap items-center justify-between gap-2'>
                  <Label htmlFor='release-git-token'>
                    {t('Personal Access Token (PAT)')}
                  </Label>
                  {props.config.has_token && (
                    <div className='flex items-center gap-2'>
                      <Button
                        type='button'
                        size='xs'
                        variant='ghost'
                        disabled={revealMutation.isPending}
                        onClick={() => {
                          if (revealedToken !== null) {
                            setRevealedToken(null)
                          } else {
                            revealMutation.mutate()
                          }
                        }}
                      >
                        {revealedToken !== null ? (
                          <>
                            <EyeOff className='size-3.5' />
                            {t('Hide token')}
                          </>
                        ) : (
                          <>
                            <Eye className='size-3.5' />
                            {t('Show token')}
                          </>
                        )}
                      </Button>
                      <Button
                        type='button'
                        size='xs'
                        variant='ghost'
                        className='text-destructive hover:text-destructive'
                        disabled={saveMutation.isPending}
                        onClick={handleClearToken}
                      >
                        <Trash2 className='size-3.5' />
                        {t('Clear saved token')}
                      </Button>
                    </div>
                  )}
                </div>
                <Input
                  id='release-git-token'
                  type={revealedToken !== null ? 'text' : 'password'}
                  value={tokenInput !== '' ? tokenInput : (revealedToken ?? '')}
                  onChange={(event) => {
                    setRevealedToken(null)
                    setTokenInput(event.target.value)
                  }}
                  placeholder={
                    props.config.has_token
                      ? t('Encrypted and saved; leave blank to keep current')
                      : t('Enter GitHub / GitLab Personal Access Token')
                  }
                />
              </div>
            </div>
          )}

          <div className='flex justify-end'>
            <Button type='submit' disabled={saveMutation.isPending}>
              {t('Save configuration')}
            </Button>
          </div>
        </form>
      </CardContent>
    </Card>
  )
}

function JobLogPanel(props: { job: ReleaseJobInfo; locale: string }) {
  const { t } = useTranslation()
  let statusBadgeVariant: 'default' | 'secondary' | 'destructive' = 'secondary'
  let statusLabel = t('Running')
  if (props.job.status === 'succeeded') {
    statusBadgeVariant = 'default'
    statusLabel = t('Succeeded')
  } else if (props.job.status === 'failed') {
    statusBadgeVariant = 'destructive'
    statusLabel = t('Failed')
  }

  return (
    <Card>
      <CardHeader className='flex flex-row flex-wrap items-center justify-between gap-2 pb-3'>
        <div className='flex items-center gap-2'>
          <Terminal className='text-muted-foreground size-4' />
          <CardTitle className='text-base'>
            {props.job.kind === 'rollback'
              ? t('Rollback execution log')
              : t('Release execution log')}
          </CardTitle>
          <Badge variant={statusBadgeVariant}>{statusLabel}</Badge>
          {props.job.dry_run && <Badge variant='outline'>{t('Dry-run')}</Badge>}
        </div>
        <span className='text-muted-foreground text-xs tabular-nums'>
          {props.job.from_slot.toUpperCase()} →{' '}
          {props.job.target_slot.toUpperCase()} ·{' '}
          {formatTimestampToDate(props.job.started_at)}
        </span>
      </CardHeader>
      <CardContent className='space-y-3'>
        {props.job.error && (
          <div className='border-destructive/40 bg-destructive/10 text-destructive rounded-md border px-3 py-2 text-xs'>
            {props.job.error}
          </div>
        )}
        <pre className='bg-muted/40 max-h-72 overflow-auto rounded-md border p-3 font-mono text-xs leading-relaxed whitespace-pre-wrap'>
          {props.job.logs.length > 0
            ? props.job.logs.join('\n')
            : t('Waiting for log output...')}
        </pre>
      </CardContent>
    </Card>
  )
}

export function ReleaseCenter() {
  const { t, i18n } = useTranslation()
  const locale = toIntlLocale(i18n.resolvedLanguage || i18n.language)
  const queryClient = useQueryClient()

  const [preflight, setPreflight] = useState<PreflightResult | null>(null)
  const [dryRun, setDryRun] = useState(false)
  const [skipGitPull, setSkipGitPull] = useState(false)
  const [forceMaintenance, setForceMaintenance] = useState(false)
  const [trackedJobId, setTrackedJobId] = useState<string | null>(null)
  const [confirmDeployOpen, setConfirmDeployOpen] = useState(false)
  const [confirmRollbackOpen, setConfirmRollbackOpen] = useState(false)
  const [confirmMaintOpen, setConfirmMaintOpen] = useState(false)

  const statusQuery = useQuery({
    queryKey: ['release-center-status'],
    queryFn: getReleaseCenterStatus,
  })
  const status: ReleaseCenterStatus | undefined = statusQuery.data

  const activeJobId = trackedJobId ?? status?.agent.active_job?.id ?? null
  const jobQuery = useQuery({
    queryKey: ['release-center-job', activeJobId],
    queryFn: () => getReleaseJob(activeJobId ?? ''),
    enabled: Boolean(activeJobId && status?.agent.online),
    refetchInterval: (query) =>
      query.state.data?.status === 'running' ? 2000 : false,
  })

  const refreshAll = () => {
    void queryClient.invalidateQueries({ queryKey: ['release-center-status'] })
    if (activeJobId) {
      void queryClient.invalidateQueries({
        queryKey: ['release-center-job', activeJobId],
      })
    }
  }

  useEffect(() => {
    if (
      jobQuery.data &&
      jobQuery.data.status !== 'running' &&
      status?.agent.active_job?.id === jobQuery.data.id
    ) {
      void queryClient.invalidateQueries({
        queryKey: ['release-center-status'],
      })
    }
  }, [jobQuery.data, queryClient, status?.agent.active_job?.id])

  const preflightMutation = useMutation({
    mutationFn: runReleasePreflight,
    onSuccess: (result) => {
      setPreflight(result)
      toast.success(
        result.up_to_date
          ? t('Preflight complete: already up to date')
          : t('Preflight complete')
      )
    },
    onError: (error) => {
      toast.error(getErrorMessage(error, t('Preflight scan failed')))
    },
  })

  const backupMutation = useMutation({
    mutationFn: triggerReleaseBackup,
    onSuccess: (info) => {
      toast.success(
        t('Database backup created: {{file}}', { file: info.filename })
      )
      refreshAll()
    },
    onError: (error) => {
      toast.error(getErrorMessage(error, t('Database backup failed')))
    },
  })

  const maintenanceMutation = useMutation({
    mutationFn: setReleaseMaintenance,
    onSuccess: (_, enabled) => {
      setConfirmMaintOpen(false)
      toast.success(
        enabled
          ? t('Switched to maintenance mode')
          : t('Restored normal service')
      )
      refreshAll()
    },
    onError: (error) => {
      toast.error(
        getErrorMessage(error, t('Failed to update maintenance mode'))
      )
    },
  })

  const deployMutation = useMutation({
    mutationFn: startReleaseDeploy,
    onSuccess: (result) => {
      setConfirmDeployOpen(false)
      setTrackedJobId(result.job_id)
      toast.success(t('Release job started'))
      refreshAll()
    },
    onError: (error) => {
      toast.error(getErrorMessage(error, t('Failed to start release')))
    },
  })

  const rollbackMutation = useMutation({
    mutationFn: startReleaseRollback,
    onSuccess: (result) => {
      setConfirmRollbackOpen(false)
      setTrackedJobId(result.job_id)
      toast.success(t('Rollback job started'))
      refreshAll()
    },
    onError: (error) => {
      toast.error(getErrorMessage(error, t('Failed to start rollback')))
    },
  })

  const agent = status?.agent
  const displayedJob =
    jobQuery.data ?? agent?.active_job ?? agent?.recent_jobs?.[0] ?? null
  const isJobRunning = displayedJob?.status === 'running'
  const agentOnline = Boolean(agent?.online)
  const activeSlot = (agent?.active_slot || 'blue').toUpperCase()
  const standbySlot = activeSlot === 'BLUE' ? 'GREEN' : 'BLUE'
  const activeSlotInfo = agent?.slots.find(
    (item) => item.slot.toUpperCase() === activeSlot
  )
  const standbySlotInfo = agent?.slots.find(
    (item) => item.slot.toUpperCase() === standbySlot
  )

  const renderRiskBadge = (riskLevel: string) => {
    if (riskLevel === 'destructive') {
      return (
        <Badge variant='destructive'>
          <ShieldAlert className='size-3.5' />
          {t('Destructive DDL detected')}
        </Badge>
      )
    }
    if (riskLevel === 'warning') {
      return (
        <Badge variant='secondary' className='text-warning'>
          <AlertTriangle className='size-3.5' />
          {t('Schema warning')}
        </Badge>
      )
    }
    return (
      <Badge variant='secondary' className='text-success'>
        <ShieldCheck className='size-3.5' />
        {t('Backward compatible')}
      </Badge>
    )
  }

  return (
    <SectionPageLayout>
      <SectionPageLayout.Title>{t('Release Center')}</SectionPageLayout.Title>
      <SectionPageLayout.Actions>
        <div className='flex flex-wrap items-center gap-2'>
          <Button
            type='button'
            size='sm'
            variant='outline'
            disabled={statusQuery.isFetching}
            onClick={refreshAll}
          >
            <RefreshCw
              className={cn('size-4', statusQuery.isFetching && 'animate-spin')}
            />
            {t('Refresh status')}
          </Button>
          <Button
            type='button'
            size='sm'
            variant='outline'
            disabled={!agentOnline || backupMutation.isPending}
            onClick={() => backupMutation.mutate()}
          >
            <DatabaseBackup className='size-4' />
            {t('Backup database')}
          </Button>
          <Button
            type='button'
            size='sm'
            disabled={preflightMutation.isPending}
            onClick={() => preflightMutation.mutate('fetch')}
          >
            <GitBranch className='size-4' />
            {t('Check updates from GitHub')}
          </Button>
        </div>
      </SectionPageLayout.Actions>

      <SectionPageLayout.Content>
        {statusQuery.isPending && <LoadingState />}
        {statusQuery.isError && (
          <ErrorState
            title={t('Failed to load release center status')}
            onRetry={() => void statusQuery.refetch()}
          />
        )}

        {status && agent && !statusQuery.isError && (
          <div className='mx-auto flex w-full max-w-7xl flex-col gap-5'>
            <p className='text-muted-foreground text-sm'>
              {t(
                'Configure Git repository and branch visually, scan SQL migration risks, and run zero-downtime blue-green or short-maintenance safe releases and rollbacks.'
              )}
            </p>

            {!agentOnline && (
              <div className='border-warning/40 bg-warning/10 flex items-start gap-2.5 rounded-lg border px-4 py-3 text-sm'>
                <AlertTriangle className='text-warning mt-0.5 size-4 shrink-0' />
                <div className='space-y-1'>
                  <p className='font-medium'>
                    {agent.configured
                      ? t('Deploy agent is offline')
                      : t('Deploy agent is not configured')}
                  </p>
                  <p className='text-muted-foreground text-xs'>
                    {agent.error
                      ? agent.error
                      : t(
                          'Start the deploy-agent service in docker-compose.blue-green.yml and configure DEPLOY_AGENT_URL + DEPLOY_AGENT_TOKEN to enable remote builds, backups, maintenance mode, and blue-green cutovers. Local Git inspection and encrypted config storage remain available.'
                        )}
                  </p>
                </div>
              </div>
            )}

            {/* 4 top status cards */}
            <div className='grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4'>
              <Card>
                <CardContent className='space-y-2'>
                  <div className='flex items-center justify-between gap-2'>
                    <span className='text-muted-foreground text-sm'>
                      {t('Deploy agent status')}
                    </span>
                    <Badge
                      variant={agentOnline ? 'secondary' : 'outline'}
                      className={cn(
                        agentOnline ? 'text-success' : 'text-muted-foreground'
                      )}
                    >
                      {agentOnline
                        ? t('Online {{version}}', {
                            version: agent.version || 'v1.0.0',
                          })
                        : t('Offline')}
                    </Badge>
                  </div>
                  <p className='truncate font-mono text-sm font-medium'>
                    {agent.workspace || '-'}
                  </p>
                  <p className='text-muted-foreground text-xs'>
                    Docker:{' '}
                    {agent.docker_connected
                      ? `${t('Connected')}${agent.docker_version ? ` (${agent.docker_version})` : ''}`
                      : t('Disconnected')}
                  </p>
                </CardContent>
              </Card>

              <Card>
                <CardContent className='space-y-2'>
                  <div className='flex items-center justify-between gap-2'>
                    <span className='text-muted-foreground text-sm'>
                      {t('Active slot')}
                    </span>
                    <Badge variant='secondary' className='font-mono'>
                      {activeSlot}
                    </Badge>
                  </div>
                  <p className='truncate font-mono text-xs'>
                    {t('Active')}:{' '}
                    {activeSlotInfo?.image || status.app_version || '-'}
                  </p>
                  <div className='flex items-center justify-between gap-2'>
                    <span className='text-muted-foreground truncate font-mono text-xs'>
                      {standbySlot}:{' '}
                      {standbySlotInfo?.running ? t('Running') : t('Standby')}
                    </span>
                    <Button
                      type='button'
                      size='xs'
                      variant='outline'
                      disabled={
                        !agentOnline ||
                        isJobRunning ||
                        rollbackMutation.isPending
                      }
                      onClick={() => setConfirmRollbackOpen(true)}
                    >
                      <RotateCcw className='size-3' />
                      {t('Rollback')}
                    </Button>
                  </div>
                </CardContent>
              </Card>

              <Card>
                <CardContent className='space-y-2'>
                  <div className='flex items-center justify-between gap-2'>
                    <span className='text-muted-foreground text-sm'>
                      {t('Current code version')}
                    </span>
                    <Badge variant='outline' className='font-mono text-xs'>
                      {agent.git.branch || status.config.branch || 'main'}
                    </Badge>
                  </div>
                  <p className='font-mono text-base font-semibold'>
                    {agent.git.commit_sha || status.app_version || '-'}
                  </p>
                  <p className='text-muted-foreground truncate text-xs'>
                    {agent.git.commit_subject || t('No Git metadata available')}
                  </p>
                </CardContent>
              </Card>

              <Card>
                <CardContent className='space-y-2'>
                  <div className='flex items-center justify-between gap-2'>
                    <span className='text-muted-foreground text-sm'>
                      {t('Maintenance mode')}
                    </span>
                    <span
                      className={cn(
                        'text-xs font-medium',
                        agent.maintenance_mode ? 'text-warning' : 'text-success'
                      )}
                    >
                      {agent.maintenance_mode
                        ? t('Maintenance active')
                        : t('Normal service')}
                    </span>
                  </div>
                  <div className='pt-1'>
                    <Button
                      type='button'
                      size='sm'
                      variant={agent.maintenance_mode ? 'default' : 'outline'}
                      disabled={!agentOnline || maintenanceMutation.isPending}
                      onClick={() => setConfirmMaintOpen(true)}
                    >
                      {agent.maintenance_mode
                        ? t('Restore normal service')
                        : t('Switch to maintenance page')}
                    </Button>
                  </div>
                </CardContent>
              </Card>
            </div>

            {/* Main 2-column grid */}
            <div className='grid grid-cols-1 gap-5 lg:grid-cols-12'>
              <div className='lg:col-span-5'>
                <GitConfigCard
                  config={status.config}
                  originUrl={agent.git.origin_url}
                  onSaved={refreshAll}
                />
              </div>

              <div className='lg:col-span-7'>
                <Card className='h-full'>
                  <CardHeader>
                    <CardTitle>
                      {t('Update preflight and smart release')}
                    </CardTitle>
                    <CardDescription>
                      {t(
                        'Automatically detects backend/frontend scope and SQL migration compatibility: backward-compatible changes use 0s blue-green deployment; destructive DDL switches to snapshot backup + 5–15s maintenance window.'
                      )}
                    </CardDescription>
                  </CardHeader>
                  <CardContent className='space-y-4'>
                    <div className='flex flex-wrap items-center gap-2'>
                      <Button
                        type='button'
                        variant='outline'
                        disabled={preflightMutation.isPending}
                        onClick={() => preflightMutation.mutate('local')}
                      >
                        {t('Scan local workspace')}
                      </Button>
                      <Button
                        type='button'
                        disabled={preflightMutation.isPending}
                        onClick={() => preflightMutation.mutate('fetch')}
                      >
                        <Rocket className='size-4' />
                        {t('Fetch & preflight')}
                      </Button>
                    </div>

                    {!preflight ? (
                      <div className='text-muted-foreground rounded-lg border border-dashed px-4 py-8 text-center text-sm'>
                        {t(
                          'Click "Fetch & preflight" or "Scan local workspace" to inspect incoming commits, scan SQL migration compatibility, and get the recommended release mode.'
                        )}
                      </div>
                    ) : (
                      <div className='space-y-3 rounded-lg border p-4'>
                        <div className='flex flex-wrap items-center justify-between gap-2'>
                          <div className='flex flex-wrap items-center gap-2'>
                            {renderRiskBadge(preflight.risk_level)}

                            <Badge variant='outline'>
                              {preflight.recommended_mode ===
                                'maintenance_window' || forceMaintenance
                                ? t('Recommended: Backup + Maintenance window')
                                : t('Recommended: Blue-green zero-downtime')}
                            </Badge>
                          </div>

                          <span className='text-muted-foreground font-mono text-xs'>
                            {preflight.current_commit} →{' '}
                            {preflight.target_commit}
                          </span>
                        </div>

                        <div className='flex flex-wrap items-center gap-2 text-xs'>
                          <Badge variant='secondary'>
                            {t('{{count}} changed files', {
                              count: formatNumber(
                                preflight.changed_files.length,
                                locale
                              ),
                            })}
                          </Badge>
                          {preflight.backend_changed && (
                            <Badge variant='outline'>{t('Backend')}</Badge>
                          )}
                          {preflight.frontend_changed && (
                            <Badge variant='outline'>{t('Frontend')}</Badge>
                          )}
                          {preflight.migration_files.length > 0 && (
                            <Badge variant='outline'>
                              {t('SQL / Model files: {{count}}', {
                                count: formatNumber(
                                  preflight.migration_files.length,
                                  locale
                                ),
                              })}
                            </Badge>
                          )}
                        </div>

                        {preflight.commits_ahead.length > 0 && (
                          <div className='space-y-1.5'>
                            <p className='text-muted-foreground text-xs font-medium'>
                              {t('Incoming commits ({{count}})', {
                                count: formatNumber(
                                  preflight.commits_ahead.length,
                                  locale
                                ),
                              })}
                            </p>
                            <ul className='bg-muted/30 max-h-36 space-y-1 overflow-auto rounded-md border p-2 text-xs'>
                              {preflight.commits_ahead.map((commit) => (
                                <li
                                  key={commit.sha}
                                  className='flex items-baseline gap-2'
                                >
                                  <span className='text-primary shrink-0 font-mono'>
                                    {commit.sha}
                                  </span>
                                  <span className='min-w-0 truncate'>
                                    {commit.subject}
                                  </span>
                                </li>
                              ))}
                            </ul>
                          </div>
                        )}

                        {preflight.risks.length > 0 && (
                          <div className='space-y-1.5'>
                            <p className='text-destructive text-xs font-medium'>
                              {t('Detected migration risks')}
                            </p>
                            <ul className='border-destructive/30 bg-destructive/5 space-y-1.5 rounded-md border p-2.5 text-xs'>
                              {preflight.risks.map((risk) => (
                                <li
                                  key={`${risk.file}-${risk.rule}-${risk.snippet}`}
                                  className='space-y-0.5'
                                >
                                  <div className='flex flex-wrap items-center gap-1.5 font-medium'>
                                    <Badge
                                      variant={
                                        risk.severity === 'destructive'
                                          ? 'destructive'
                                          : 'secondary'
                                      }
                                    >
                                      {risk.rule}
                                    </Badge>
                                    <span className='font-mono'>
                                      {risk.file}
                                    </span>
                                  </div>
                                  <code className='text-muted-foreground block break-all'>
                                    {risk.snippet}
                                  </code>
                                </li>
                              ))}
                            </ul>
                          </div>
                        )}
                      </div>
                    )}

                    {/* Checkboxes matching screenshot */}
                    <div className='grid grid-cols-1 gap-3 pt-1 sm:grid-cols-2'>
                      <label className='flex cursor-pointer items-center gap-2 text-sm'>
                        <Checkbox
                          checked={dryRun}
                          onCheckedChange={(checked) =>
                            setDryRun(checked === true)
                          }
                        />
                        <span>
                          {t('Dry-run only (do not build or switch traffic)')}
                        </span>
                      </label>
                      <label className='flex cursor-pointer items-center gap-2 text-sm'>
                        <Checkbox
                          checked={skipGitPull}
                          onCheckedChange={(checked) =>
                            setSkipGitPull(checked === true)
                          }
                        />
                        <span>
                          {t('Skip git pull (deploy current server code)')}
                        </span>
                      </label>
                      <label className='flex cursor-pointer items-center gap-2 text-sm sm:col-span-2'>
                        <Checkbox
                          checked={forceMaintenance}
                          onCheckedChange={(checked) =>
                            setForceMaintenance(checked === true)
                          }
                        />
                        <span>
                          {t(
                            'Force short maintenance window (with automatic backup)'
                          )}
                        </span>
                      </label>
                    </div>

                    <div className='flex flex-wrap items-center justify-between gap-3 border-t pt-4'>
                      <span className='text-muted-foreground text-xs'>
                        {t('Target slot: {{slot}}', { slot: standbySlot })}
                      </span>
                      <Button
                        type='button'
                        disabled={
                          !agentOnline ||
                          isJobRunning ||
                          deployMutation.isPending
                        }
                        onClick={() => setConfirmDeployOpen(true)}
                      >
                        <Play className='size-4' />
                        {dryRun ? t('Run dry-run') : t('Start release')}
                      </Button>
                    </div>
                  </CardContent>
                </Card>
              </div>
            </div>

            {displayedJob && <JobLogPanel job={displayedJob} locale={locale} />}

            {agent.backups.length > 0 && (
              <Card>
                <CardHeader className='flex flex-row items-center gap-2 pb-3'>
                  <History className='text-muted-foreground size-4' />
                  <CardTitle className='text-base'>
                    {t('Recent database backups')}
                  </CardTitle>
                </CardHeader>
                <CardContent>
                  <ul className='divide-y text-sm'>
                    {agent.backups.map((backup) => (
                      <li
                        key={backup.filename}
                        className='flex flex-wrap items-center justify-between gap-2 py-2'
                      >
                        <span className='flex items-center gap-2 font-mono text-xs'>
                          <CheckCircle2 className='text-success size-3.5 shrink-0' />
                          {backup.filename}
                        </span>
                        <span className='text-muted-foreground text-xs tabular-nums'>
                          {formatBytes(backup.size_bytes, locale)} ·{' '}
                          {formatTimestampToDate(backup.created_at)}
                        </span>
                      </li>
                    ))}
                  </ul>
                </CardContent>
              </Card>
            )}

            <ConfirmDialog
              open={confirmDeployOpen}
              onOpenChange={(open) => {
                if (!deployMutation.isPending) setConfirmDeployOpen(open)
              }}
              title={
                dryRun ? t('Confirm dry-run release') : t('Confirm release')
              }
              desc={t('Deploy to slot {{target}}? Mode: {{mode}}.', {
                target: standbySlot,
                mode:
                  forceMaintenance ||
                  preflight?.recommended_mode === 'maintenance_window'
                    ? t('Backup + Short maintenance window')
                    : t('Blue-green zero-downtime'),
              })}
              confirmText={dryRun ? t('Run dry-run') : t('Start release')}
              isLoading={deployMutation.isPending}
              handleConfirm={() =>
                deployMutation.mutate({
                  dry_run: dryRun,
                  skip_git_pull: skipGitPull,
                  force_maintenance: forceMaintenance,
                })
              }
            />

            <ConfirmDialog
              open={confirmRollbackOpen}
              onOpenChange={(open) => {
                if (!rollbackMutation.isPending) setConfirmRollbackOpen(open)
              }}
              title={t('Confirm slot rollback')}
              desc={t('Switch traffic back from {{current}} to {{target}}?', {
                current: activeSlot,
                target: standbySlot,
              })}
              confirmText={t('Rollback')}
              destructive
              isLoading={rollbackMutation.isPending}
              handleConfirm={() => rollbackMutation.mutate()}
            />

            <ConfirmDialog
              open={confirmMaintOpen}
              onOpenChange={(open) => {
                if (!maintenanceMutation.isPending) setConfirmMaintOpen(open)
              }}
              title={
                agent.maintenance_mode
                  ? t('Restore normal service')
                  : t('Switch to maintenance page')
              }
              desc={
                agent.maintenance_mode
                  ? t('Re-enable public API and web traffic immediately?')
                  : t(
                      'Public requests will receive HTTP 503 with the maintenance page while the Release Center remains accessible to root administrators.'
                    )
              }
              confirmText={
                agent.maintenance_mode
                  ? t('Restore normal service')
                  : t('Switch to maintenance page')
              }
              destructive={!agent.maintenance_mode}
              isLoading={maintenanceMutation.isPending}
              handleConfirm={() =>
                maintenanceMutation.mutate(!agent.maintenance_mode)
              }
            />
          </div>
        )}
      </SectionPageLayout.Content>
    </SectionPageLayout>
  )
}
