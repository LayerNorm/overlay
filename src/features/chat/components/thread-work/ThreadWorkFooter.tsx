'use client'

import { openSettings, UPGRADE_SETTINGS } from '@/shared/app/settings-location'
import { useEffect, useState } from 'react'
import { toast } from '@overlay/ui/primitives'
import { effectiveAgentEnvironmentStatus } from '@/shared/agents/environment-status'
import { localPathName } from '@/shared/agents/local-paths'
import { MAC_WORK_FOLDER, folderKey, folderLabel, type ThreadFolder } from '@/shared/agents/thread-work'
import { groupComputers } from '@/shared/agents/your-computers'
import type { ThreadWorkControls } from './useThreadWork'
import { FolderMenu, folderPlace, filesFolderRow, RunsOnMenu } from '../ComposerMenus'

/**
 * A cloud thread's place and folder, under the message box (internal/develop/thread-folders.md). Both can change between
 * replies. Cloud and the person's connected computers are offered everywhere; in the desktop app, This computer turns a
 * new thread into one that runs here, or moves a started one.
 */

const GITHUB_RESULTS: Record<string, string> = {
  not_configured: 'GitHub isn’t set up on this Overlay server yet.',
  expired: 'Connecting GitHub took too long. Try again.',
  signed_in_as_someone_else: 'You came back signed in as someone else. Sign in as the person who started connecting GitHub.',
  not_installed: 'The Overlay GitHub App isn’t installed on any account you can access. Install it on GitHub, then connect again.',
  cancelled: 'Connecting GitHub was cancelled.',
  workspace: 'That workspace isn’t available to you.',
  connect_failed: 'Connecting GitHub didn’t work. Try again.',
}

/** GitHub sends people back here with the result in the address; show it once and tidy the address. */
function useGitHubConnectResult() {
  useEffect(() => {
    const url = new URL(window.location.href)
    const connected = url.searchParams.get('github') === 'connected'
    const error = url.searchParams.get('githubError')
    if (!connected && !error) return
    if (connected) toast('GitHub is connected. Its repositories are in the folder menu.')
    else toast.error(GITHUB_RESULTS[error ?? ''] ?? GITHUB_RESULTS.connect_failed)
    url.searchParams.delete('github')
    url.searchParams.delete('githubError')
    window.history.replaceState(window.history.state, '', url.toString())
  }, [])
}

/** The folders a cloud thread may work in: Overlay Files, GitHub, and those approved on the computer it uses. */
function folderRowsFor(controls: ThreadWorkControls) {
  const { options, folder, computer, local } = controls
  const row = (choice: ThreadFolder, title: string) => ({
    key: folderKey(choice),
    title,
    ...folderPlace(choice),
    github: choice.source === 'github',
    selected: Boolean(folder && folderKey(folder) === folderKey(choice)),
    onSelect: () => controls.chooseFolder(choice),
  })
  const roots = computer.kind === 'mac' ? options?.macs.find((mac) => mac.environmentId === computer.environmentId)?.roots ?? [] : []
  // The work folder only holds copies; a thread with no folder already works there.
  const paths = new Set(roots.filter((path) => localPathName(path) !== MAC_WORK_FOLDER))
  if (folder?.source === 'mac') paths.add(folder.path)
  const own = computer.kind === 'mac'
    ? [...paths].map((path) => row({ source: 'mac', environmentId: computer.environmentId, path }, localPathName(path))) : []
  const overlay = (options?.folders ?? []).map((option) => ({
    ...row({ source: 'overlay', fileId: option.fileId, name: option.name }, option.path), ...filesFolderRow(option),
  }))
  // Repositories are cloned in the cloud only.
  const github = local ? [] : (controls.repositories ?? []).map(({ repository, installationId }) => (
    row({ source: 'github', repository, installationId }, repository.split('/')[1] ?? repository)
  ))
  const connected = Boolean(options?.githubConnected)
  return {
    items: [
      { key: 'none', title: 'No folder', selected: !folder, onSelect: () => controls.chooseFolder(null) },
      ...own, ...overlay, ...github,
    ],
    loading: !local && connected && controls.repositories === null ? 'Loading repositories…' : undefined,
    onGitHub: local ? undefined : controls.connectGitHub,
    gitHubLabel: connected ? 'Connect GitHub again…' : 'Connect GitHub…',
  }
}

export function ThreadWorkFooter({ controls, onMakePrivate, onMoveToComputer, cloudNeedsPlan = false, switching = false }: {
  controls: ThreadWorkControls
  /** This computer: turns this new thread into one that runs on this computer (internal/develop/private-threads.md). */
  onMakePrivate?: () => void
  /** This computer, after the first message: the thread moves there and continues ("Moving a thread"). */
  onMoveToComputer?: () => void
  /** Free: Cloud opens the plans. */
  cloudNeedsPlan?: boolean
  switching?: boolean
}) {
  // When the menu opened, to tell which computers are online.
  const [now, setNow] = useState(() => Date.now())
  useGitHubConnectResult()
  const { computer, folder, started, thisComputer, options } = controls
  if (!controls.ready) return null
  const allowed = Boolean(options?.localComputer)
  const onThisComputer = started ? onMoveToComputer : onMakePrivate
  const plans = () => openSettings(UPGRADE_SETTINGS)
  const computers = groupComputers((options?.macs ?? []).map((mac) => ({
    ...mac, id: mac.environmentId, kind: 'local', status: effectiveAgentEnvironmentStatus(mac, now),
    filesystemGrant: { mode: 'selected_roots', roots: mac.roots },
  }))).computers
    // In the desktop app, This computer has its own row.
    .filter((group) => !(thisComputer.available && group.rows.some(({ id }) => id === thisComputer.environmentId)))
    .map(({ computer: mac, rows }) => ({
      id: mac.id,
      name: mac.name,
      online: mac.status === 'online',
      off: rows.some(({ pausedAt }) => pausedAt !== undefined),
      selected: computer.kind === 'mac' && rows.some(({ id }) => id === computer.environmentId),
      onSelect: () => (cloudNeedsPlan ? plans() : controls.chooseComputer({ kind: 'mac', environmentId: mac.id })),
    }))
  return (
    <>
      <RunsOnMenu
        label={switching ? 'Moving…' : computer.kind === 'mac' ? controls.computerName ?? 'Another computer' : 'Cloud'}
        local={computer.kind === 'mac'}
        disabled={switching || controls.busy}
        onOpen={() => setNow(Date.now())}
        thisComputer={thisComputer.available
          ? { name: thisComputer.name, selected: false, canRun: allowed && Boolean(onThisComputer), onSelect: () => onThisComputer?.() }
          : undefined}
        computers={computers}
        computersAllowed={allowed}
        hasCloud={started || Boolean(options?.cloud)}
        cloudNeedsPlan={cloudNeedsPlan}
        onCloud={() => (cloudNeedsPlan ? plans() : controls.chooseComputer({ kind: 'cloud' }))}
        onSettings={() => openSettings('/app/settings?section=computers')}
      />
      <FolderMenu
        label={folder ? folderLabel(folder) : 'No folder'}
        github={folder?.source === 'github'}
        disabled={switching || controls.busy}
        onOpen={controls.loadRepositories}
        {...folderRowsFor(controls)}
      />
      <span className="flex-1" />
    </>
  )
}
