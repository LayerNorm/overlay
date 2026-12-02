'use client'

import { useEffect, useState, type ReactNode } from 'react'
import { useRouter } from 'next/navigation'
import { Cloud, Folder, Github, Laptop, X } from 'lucide-react'
import { Button, toast } from '@overlay/ui/primitives'
import { folderName } from '@/components/desktop/this-computer'
import { folderKey, folderLabel, type ThreadFolder } from '@/shared/agents/thread-work'
import type { ThreadWorkControls } from './useThreadWork'
import { ComposerMenuRow, FolderMenu, FolderRows, folderPlace, RunsOnMenu } from '../ComposerMenus'
import { CloudSyncChoice } from '../private-threads/CloudSyncChoice'

/**
 * An agent thread's computer and folder (internal/develop/thread-folders.md). The desktop app shows both under the
 * message box. The web has no row there: every new thread runs in the cloud and its folder is chosen from the + menu.
 * Both are fixed once the thread has a message, and shown as plain labels.
 */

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

/** The folders a thread may work in for where it runs: on this computer and Overlay Files, or Overlay Files and GitHub. */
function folderRowsFor(controls: ThreadWorkControls) {
  const { options, repositories, thisComputer, local, folder } = controls
  const row = (choice: ThreadFolder, title: string) => ({
    key: folderKey(choice),
    title,
    ...folderPlace(choice),
    github: choice.source === 'github',
    selected: Boolean(folder && folderKey(folder) === folderKey(choice)),
    onSelect: () => controls.chooseFolder(choice),
  })
  const { environmentId } = thisComputer
  const onComputer = local && environmentId
    ? thisComputer.folders.map((path) => row({ source: 'mac', environmentId, path }, folderName(path)))
    : []
  const overlay = (options?.folders ?? []).map((option) => ({
    ...row({ source: 'overlay', fileId: option.fileId, name: option.name }, option.path),
    path: `${option.path} · ${option.scope === 'workspace' ? 'Workspace files' : 'Personal files'}`,
  }))
  const github = local ? [] : (repositories ?? []).map(({ repository, installationId }) => (
    row({ source: 'github', repository, installationId }, repository.split('/')[1] ?? repository)
  ))
  const connected = Boolean(options?.githubConnected)
  return {
    items: [
      { key: 'none', title: 'No folder', selected: !folder, onSelect: () => controls.chooseFolder(null) },
      ...onComputer, ...overlay, ...github,
    ],
    loading: !local && connected && repositories === null ? 'Loading repositories…' : undefined,
    onGitHub: local ? undefined : controls.connectGitHub,
    gitHubLabel: connected ? 'Connect GitHub again…' : 'Connect GitHub…',
  }
}

export function ThreadWorkFooter({ controls, onMakePrivate, switching = false }: {
  controls: ThreadWorkControls
  /** Cloud sync off: turns this new thread on this computer into a private one (internal/develop/private-threads.md). */
  onMakePrivate?: () => void
  switching?: boolean
}) {
  const router = useRouter()
  const folderRows = folderRowsFor(controls)
  useGitHubConnectResult()
  const { computer, folder, local, started, thisComputer, options, connecting } = controls
  if (!controls.ready) return null
  const desktop = thisComputer.available
  const where = local ? (thisComputer.environmentId === (computer.kind === 'mac' ? computer.environmentId : null) ? 'This computer' : controls.computerName ?? 'Another computer') : 'Cloud'
  const WhereIcon = local ? Laptop : Cloud

  if (started || controls.readOnly) {
    // On the web a started thread shows only its folder; the desktop app also shows where it runs.
    if (!desktop && !folder) return null
    return (
      <>
        {desktop ? <Fixed><WhereIcon size={12} strokeWidth={1.75} className="shrink-0" /><span className="truncate">{where}</span></Fixed> : null}
        <Fixed><FolderIcon folder={folder} size={12} /><span className="truncate">{folder ? folderLabel(folder) : 'No folder'}</span></Fixed>
        <span className="flex-1" />
        {desktop && folder?.source === 'mac' ? <CopyToFiles controls={controls} /> : null}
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
        label={connecting ? 'Connecting…' : where}
        local={local}
        disabled={connecting}
        computerName={thisComputer.name}
        canRunHere={Boolean(options?.localComputer)}
        hasCloud={Boolean(options?.cloud)}
        onThisComputer={() => void controls.chooseThisComputer()}
        onCloud={controls.chooseCloud}
        onSettings={() => router.push('/app/settings?section=desktop')}
      />
      <FolderMenu
        label={folder ? folderLabel(folder) : 'No folder'}
        github={folder?.source === 'github'}
        disabled={connecting}
        onOpen={controls.loadRepositories}
        {...folderRows}
        onChoose={local ? () => void controls.chooseLocalFolder() : undefined}
      />
      <span className="flex-1" />
      {folder?.source === 'mac' ? <CopyToFiles controls={controls} /> : null}
      <PrivateSwitch shown={local} onMakePrivate={onMakePrivate} disabled={connecting || switching} />
    </>
  )
}

/** Cloud sync, offered only for a new thread on this computer in a desktop app that can run private threads. */
function PrivateSwitch({ shown, onMakePrivate, disabled }: { shown: boolean; onMakePrivate?: () => void; disabled: boolean }) {
  if (!shown || !onMakePrivate) return null
  return <CloudSyncChoice synced disabled={disabled} onChoose={(synced) => { if (!synced) onMakePrivate() }} />
}

/** The one-time copy of a folder on this computer into Overlay Files, so cloud threads can use it. */
function CopyToFiles({ controls }: { controls: ThreadWorkControls }) {
  const [copying, setCopying] = useState(false)
  return (
    <Button
      variant="ghost"
      size="xs"
      disabled={copying}
      className="h-6 shrink-0 gap-1.5 px-2 text-[11px] text-(--muted) max-sm:hidden"
      onClick={() => {
        setCopying(true)
        void controls.copyToFiles().finally(() => setCopying(false))
      }}
    >
      <Cloud size={12} />{copying ? 'Copying…' : 'Copy to Overlay Files'}
    </Button>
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

/** Stands in for the message box when a local thread is opened anywhere but its own computer. */
export function LocalThreadNotice({ computerName }: { computerName: string | null }) {
  return (
    <div className="mx-auto w-full max-w-[896px] px-3 pb-5 pt-2 lg:px-0">
      <div role="note" className="flex items-center gap-3 rounded-2xl border border-(--border) bg-(--surface-subtle) px-4 py-3">
        <Laptop size={16} strokeWidth={1.75} className="shrink-0 text-(--muted)" />
        <div className="min-w-0">
          <p className="text-[13px] text-(--foreground)">This is a local thread</p>
          <p className="text-xs leading-relaxed text-(--muted-light)">
            {computerName ? `It runs on ${computerName}. Open Overlay on that computer to continue it.` : 'It runs on the computer it was started on. Open Overlay on that computer to continue it.'}
          </p>
        </div>
      </div>
    </div>
  )
}
