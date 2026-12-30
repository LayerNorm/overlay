import React, { useCallback, useEffect, useState } from 'react'
import { Alert } from 'react-native'
import type { GitHubRepositoryResource } from '@overlay/api-client'
import { useLiveResource } from '../../hooks/useLiveResource'
import { errorText } from '../../lib/errorText'
import { hapticNotify } from '../../lib/haptics'
import { ConnectError, chooseGitHubRepositories, connectGitHub } from '../../services/connectedAppsService'
import { api, mutateConvex } from '../../services/convexClient'
import { mobileOverlayAppClient } from '../../services/overlayClient'
import { CreatureEmpty } from '../creatures/CreatureEmpty'
import { PillButton } from '../creatures/PillButton'
import { Group, GroupRow } from '../ui/Grouped'
import { Hero, PageLoading, SettingsPage, confirmRemoval } from '../ui/SettingsPage'
import { AppMark, useConnectionScope } from './ConnectionsPage'

/** Settings › Connections › GitHub: the accounts agents may work in, and their repositories (internal/develop/thread-folders.md). */
export function GitHubPage() {
  const workspaceId = useConnectionScope()
  const accounts = useLiveResource(api.integrations.githubInstallations.list, workspaceId ? { workspaceId } : null)
  const [busy, setBusy] = useState(false)
  const [repositories, setRepositories] = useState<GitHubRepositoryResource[] | null>(null)
  const count = accounts.data?.length ?? 0
  const loadRepositories = useCallback(() => {
    if (!workspaceId || !count) return
    void mobileOverlayAppClient.github.repositories(workspaceId)
      .then((result) => setRepositories(result.repositories))
      .catch(() => setRepositories([]))
  }, [count, workspaceId])
  useEffect(loadRepositories, [loadRepositories])
  if (accounts.error) return <SettingsPage fill><CreatureEmpty title="Could not load GitHub" detail="Check your connection and try again." shape="cloud" color="#94a3b8" action="Try again" onAction={accounts.retry} /></SettingsPage>
  if (!workspaceId || !accounts.data) return <SettingsPage><PageLoading /></SettingsPage>

  const run = (work: () => Promise<unknown>) => {
    if (busy) return
    setBusy(true)
    work()
      .catch((reason: unknown) => {
        if (reason instanceof ConnectError && reason.code === 'not_installed') {
          Alert.alert('Choose your repositories first', 'GitHub asks which ones Overlay may open. Then connect again.', [
            { text: 'Cancel', style: 'cancel' }, { text: 'Open GitHub', onPress: () => choose() },
          ])
        } else Alert.alert('GitHub wasn’t connected', errorText(reason, 'Try again in a moment.'))
      })
      .finally(() => setBusy(false))
  }
  const connect = () => run(async () => {
    if (!await connectGitHub(workspaceId)) return
    hapticNotify()
    loadRepositories()
  })
  const choose = () => run(async () => {
    await chooseGitHubRepositories()
    loadRepositories()
  })
  if (!accounts.data.length) {
    return (
      <SettingsPage>
        <Hero picture={<AppMark app="github" size={40} />} title="Not connected" detail="Let agents work in your repositories and open pull requests." />
        <PillButton label="Connect GitHub" busy={busy} onPress={connect} />
      </SettingsPage>
    )
  }
  return (
    <SettingsPage>
      <Group>
        {accounts.data.map((account) => (
          <GroupRow key={account.installationId} picture={<AppMark app="github" />} title={account.accountLogin} detail={account.accountType === 'Organization' ? 'Organization' : 'Your account'} />
        ))}
        <GroupRow symbol="plus" title="Connect another account" chevron={false} disabled={busy} onPress={connect} />
      </Group>
      <Group label="Repositories" hint="Agents can only open these.">
        {repositories === null ? <GroupRow symbol="folder" title="Loading…" />
          : repositories.map((item) => <GroupRow key={item.repository} symbol={item.private ? 'lock' : 'folder'} title={item.repository} />)}
        <GroupRow symbol="slider.horizontal.3" title="Choose repositories" detail="Opens GitHub" disabled={busy} onPress={choose} />
      </Group>
      <Group inset={16}>
        {accounts.data.map((account) => (
          <GroupRow key={account.installationId} title={accounts.data!.length > 1 ? `Disconnect ${account.accountLogin}` : 'Disconnect GitHub'} destructive onPress={() => confirmRemoval({
            title: `Disconnect ${account.accountLogin}?`, detail: 'Agents can’t open its repositories anymore. Nothing on GitHub changes.', action: 'Disconnect', failed: 'Could not disconnect',
            run: () => mutateConvex(api.integrations.githubInstallations.remove, { workspaceId, installationId: account.installationId })
              .catch(() => { throw new Error('Only the person who connected this account, or an owner or admin, can disconnect it.') }),
          })} />
        ))}
      </Group>
    </SettingsPage>
  )
}
