'use client'

import { openSettings, UPGRADE_SETTINGS } from '@/shared/app/settings-location'
import { useEffect, useState, type ReactNode } from 'react'
import { Folder, Github, Laptop, X } from 'lucide-react'
import { Button, toast } from '@overlay/ui/primitives'
import { folderKey, folderLabel, type ThreadFolder } from '@/shared/agents/thread-work'
import type { ThreadWorkControls } from './useThreadWork'
import { ComposerMenuRow, FolderMenu, FolderRows, folderPlace, RunsOnMenu } from '../ComposerMenus'

/**
 * A cloud thread's place and folder (internal/develop/thread-folders.md). The desktop app shows both under the message
 * box, where This computer turns the new thread into one on this computer. The web has no row there: its folder is
 * chosen from the + menu. Both are fixed once the thread has a message, and shown as plain labels.
 */

/** New threads in the desktop app start on this computer; each is moved there once, and only before it starts. */
const movedToThisComputer = new Set<string>()

/** A choice that can no longer change. */
function Fixed({ children }: { children: ReactNode }) {
  return (
    <span title="Set when the thread started" className="inline-flex h-6 min-w-0 max-w-[220px] items-center gap-1.5 px-1.5 text-[11px] text-(--muted-light)">
      {children}
    </span>
  )
}

function FolderIcon({ folder, size }: { folder: ThreadFolder | null; size: number }) {
  if (folder?.source === 'github') return <Github size={size} strokeWidth={1.75} aria-hidden className="shrink-0" />
  if (folder?.source === 'mac') return <Laptop size={size} strokeWidth={1.75} aria-hidden className="shrink-0" />
  return <Folder size={size} strokeWidth={1.75} aria-hidden className={`shrink-0 ${folder ? '' : 'opacity-60'}`} />
}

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

/** The folders a cloud thread may work in: Overlay Files and GitHub. */
function folderRowsFor(controls: ThreadWorkControls) {
  const { options, repositories, folder } = controls
  const row = (choice: ThreadFolder, title: string) => ({
    key: folderKey(choice),
    title,
    ...folderPlace(choice),
    github: choice.source === 'github',
    selected: Boolean(folder && folderKey(folder) === folderKey(choice)),
    onSelect: () => controls.chooseFolder(choice),
  })
  const overlay = (options?.folders ?? []).map((option) => ({
    ...row({ source: 'overlay', fileId: option.fileId, name: option.name }, option.path),
    path: `${option.path} · ${option.scope === 'workspace' ? 'Workspace files' : 'Personal files'}`,
  }))
  const github = (repositories ?? []).map(({ repository, installationId }) => (
    row({ source: 'github', repository, installationId }, repository.split('/')[1] ?? repository)
  ))
  const connected = Boolean(options?.githubConnected)
  return {
    items: [
      { key: 'none', title: 'No folder', selected: !folder, onSelect: () => controls.chooseFolder(null) },
      ...overlay, ...github,
    ],
    loading: connected && repositories === null ? 'Loading repositories…' : undefined,
    onGitHub: controls.connectGitHub,
    gitHubLabel: connected ? 'Connect GitHub again…' : 'Connect GitHub…',
  }
}

const NOOP = () => {}

export function ThreadWorkFooter({ controls, conversationId, onMakePrivate, onMoveToComputer, cloudNeedsPlan = false, switching = false }: {
  controls: ThreadWorkControls
  conversationId: string
  /** This computer: turns this new thread into one that runs on this computer (internal/develop/private-threads.md). */
  onMakePrivate?: () => void
  /** This computer, after the first message: the thread moves there and continues ("Moving a thread"). */
  onMoveToComputer?: () => void
  /** Free: Cloud opens the plans. */
  cloudNeedsPlan?: boolean
  switching?: boolean
}) {
  const folderRows = folderRowsFor(controls)
  useGitHubConnectResult()
  const { computer, folder, started, thisComputer, options, work } = controls
  const desktop = thisComputer.available
  const canRunHere = Boolean(options?.localComputer && onMakePrivate)
  // Nothing chosen yet: a new thread in the desktop app runs on this computer.
  const untouched = Boolean(work && !work.computer && work.folders.length === 0)
  useEffect(() => {
    if (thisComputer.panel || !controls.ready || started || !desktop || !canRunHere || !untouched || movedToThisComputer.has(conversationId)) return
    movedToThisComputer.add(conversationId)
    onMakePrivate?.()
  }, [thisComputer.panel, canRunHere, controls.ready, conversationId, desktop, onMakePrivate, started, untouched])
  if (!controls.ready) return null
  const usesComputer = computer.kind === 'mac' ? controls.computerName ?? 'your computer' : null

  const chooseCloud = () => {
    if (cloudNeedsPlan) openSettings(UPGRADE_SETTINGS)
    else controls.chooseCloud()
  }

  if (started || controls.readOnly) {
    // On the web a started thread shows only its folder and computer; the desktop app also shows where it runs, and
    // can move it to this computer.
    if (!desktop && !folder && !usesComputer) return null
    const canMove = Boolean(options?.localComputer && onMoveToComputer && !controls.readOnly)
    return (
      <>
        {desktop ? (
          <RunsOnMenu
            label={switching ? 'Moving…' : 'Cloud'}
            local={false}
            disabled={switching || !canMove}
            computerName={thisComputer.name}
            canRunHere={canMove}
            hasCloud
            onThisComputer={() => onMoveToComputer?.()}
            onCloud={NOOP}
            onSettings={() => openSettings('/app/settings?section=computers')}
          />
        ) : null}
        {usesComputer ? <Fixed><Laptop size={12} strokeWidth={1.75} className="shrink-0" /><span className="truncate">Uses {usesComputer}</span></Fixed> : null}
        {folder || desktop ? <Fixed><FolderIcon folder={folder} size={12} /><span className="truncate">{folder ? folderLabel(folder) : 'No folder'}</span></Fixed> : null}
        <span className="flex-1" />
      </>
    )
  }

  if (!desktop) {
    // Nothing sits under the message box until a folder is chosen from the + menu.
    if (!folder) return null
    return (
      <>
        <span className="inline-flex h-6 max-w-[260px] items-center gap-1.5 pl-1.5 text-[11px] text-(--muted)">
          <FolderIcon folder={folder} size={12} />
          <span className="truncate">{folderLabel(folder)}</span>
        </span>
        <Button variant="ghost" size="xs" aria-label={`Stop working in ${folderLabel(folder)}`} className="size-6 p-0 text-(--muted-light)" onClick={() => controls.chooseFolder(null)}>
          <X size={11} />
        </Button>
      </>
    )
  }

  return (
    <>
      <RunsOnMenu
        label={switching ? 'Moving…' : 'Cloud'}
        local={false}
        disabled={switching}
        computerName={thisComputer.name}
        canRunHere={canRunHere}
        hasCloud={Boolean(options?.cloud)}
        cloudNeedsPlan={cloudNeedsPlan}
        onThisComputer={() => onMakePrivate?.()}
        onCloud={chooseCloud}
        onSettings={() => openSettings('/app/settings?section=computers')}
      />
      <FolderMenu
        label={folder ? folderLabel(folder) : 'No folder'}
        github={folder?.source === 'github'}
        disabled={switching}
        onOpen={controls.loadRepositories}
        {...folderRows}
      />
      <span className="flex-1" />
    </>
  )
}

/**
 * In the + menu on the web: the folder a new cloud thread works in. The desktop app chooses it under the message box.
 */
export function ThreadFolderMenuItems({ controls }: { controls: ThreadWorkControls }) {
  const [open, setOpen] = useState(false)
  const { folder } = controls
  if (!controls.ready || controls.started || controls.local || controls.thisComputer.available) return null
  return (
    <>
      <ComposerMenuRow
        Icon={Folder}
        label="Work in a folder"
        note={folder ? folderLabel(folder) : undefined}
        expanded={open}
        keepOpen
        onSelect={() => {
          setOpen((value) => !value)
          controls.loadRepositories()
        }}
      />
      {open ? <div role="group" aria-label="Folders" className="pl-3"><FolderRows {...folderRowsFor(controls)} /></div> : null}
    </>
  )
}
