'use client'

import { openSettings, UPGRADE_SETTINGS } from '@/shared/app/settings-location'
import { useEffect, useEffectEvent, useState, type ReactNode } from 'react'
import { moveToCloudRequest } from '@/shared/app/one-shot-request'
import { Folder } from 'lucide-react'
import { useQuery } from 'convex/react'
import { ConfirmDialog } from '@overlay/ui/overlays'
import { api } from '../../../../../convex/_generated/api'
import type { DesktopBridge } from '@overlay/desktop-bridge'
import { useThisComputer } from '@/components/desktop/useThisComputer'
import { folderName } from '@/components/desktop/this-computer'
import { FolderMenu, folderPlace, filesFolderRow, RunsOnMenu } from '../ComposerMenus'
import { SyncSwitch } from './CloudSyncChoice'
import type { LocalThread } from './private-thread-types'
import type { useLocalThreadSync } from './useLocalThreadSync'
import { usePrivateThreadSwitch } from './usePrivateThreadSwitch'

const NOOP = () => {}

/**
 * Where the thread runs, its folder and the Sync switch, under the message box. Where it runs can change at any point
 * (internal/develop/private-threads.md, "Moving a thread"), and so can its folder and Sync. The folder menu has the same
 * folders as a cloud thread that uses a computer: those on this computer and those in Overlay Files.
 */
export function PrivateThreadFooter({ bridge, thread, started, canChangeFolder, busy, sync, onFolder, onFilesFolder, draft, onCloud }: {
  bridge: DesktopBridge
  thread: LocalThread
  started: boolean
  /** This version of the desktop app can change the folder after the first message. */
  canChangeFolder: boolean
  busy: boolean
  sync: ReturnType<typeof useLocalThreadSync>
  onFolder(folder: string | null): void | Promise<void>
  /** A folder in Overlay Files, which is copied to this computer first. */
  onFilesFolder(folderId: string, environmentId: string): Promise<void>
  draft: string
  /** What choosing Cloud does instead of moving the thread, such as for an automation. */
  onCloud?(): void
}) {
  const thisComputer = useThisComputer(thread.workspaceId)
  const switcher = usePrivateThreadSwitch(thread.workspaceId, draft)
  const cloudAllowed = useQuery(api.agents.threadMoves.cloudAllowed, { workspaceId: thread.workspaceId })
  const options = useQuery(api.agents.threadWork.options, { workspaceId: thread.workspaceId, agentId: thread.agentId })
  const [copying, setCopying] = useState(false)
  const { environmentId } = thisComputer
  const [confirming, setConfirming] = useState(false)
  const folderLabelText = thread.folder ? folderName(thread.folder) : 'No folder'
  const fixed = (icon: ReactNode, label: string) => (
    <span title="Set when the thread started" className="inline-flex h-6 min-w-0 max-w-[220px] items-center gap-1.5 px-1.5 text-[11px] text-(--muted-light)">
      {icon}<span className="truncate">{label}</span>
    </span>
  )
  const syncSwitch = sync.synced === null ? null : (
    <SyncSwitch synced={sync.synced} folder={thread.folder} canUploadFolder={Boolean(thisComputer.environmentId)} disabled={sync.changing}
      onTurnOn={(choice) => void sync.turnOn(choice)} onTurnOff={() => void sync.turnOff()} />
  )
  const moveStarted = async () => {
    setConfirming(false)
    await switcher.moveToCloud({ agentId: thread.agentId, threadId: thread.id }, sync.moveToCloud)
  }
  const chooseCloud = () => {
    // Free runs threads on the person's computer only.
    if (cloudAllowed === false) {
      openSettings(UPGRADE_SETTINGS)
      return
    }
    if (onCloud) {
      onCloud()
      return
    }
    if (!started) {
      void switcher.moveToCloud({ agentId: thread.agentId, threadId: thread.id })
      return
    }
    // A folder on this computer goes to Files first, so the cloud thread can work in it: ask before uploading it.
    if (thread.folder) setConfirming(true)
    else void moveStarted()
  }
  // "Move to cloud…" in the thread's menus, once everything the move depends on is known.
  const canMove = cloudAllowed !== undefined && sync.synced !== null && !busy && !copying && !switcher.switching && !sync.changing
  const takeMove = useEffectEvent(() => { if (canMove && moveToCloudRequest.take(thread.id)) chooseCloud() })
  useEffect(() => {
    queueMicrotask(takeMove)
    return moveToCloudRequest.listen(() => queueMicrotask(takeMove))
  }, [canMove, thread.id])
  const runsOn = (
    <RunsOnMenu
      label={sync.changing && started ? 'Moving…' : 'This computer'}
      local
      disabled={busy || copying || switcher.switching || sync.changing}
      thisComputer={{ name: thisComputer.name, selected: true, canRun: true, onSelect: NOOP }}
      hasCloud
      cloudNeedsPlan={cloudAllowed === false}
      onCloud={chooseCloud}
      onSettings={() => openSettings('/app/settings?section=computers')}
    />
  )
  const dialog = thread.folder ? (
    <MoveFolderToCloudDialog open={confirming} folder={folderName(thread.folder)} synced={sync.synced === true}
      onCancel={() => setConfirming(false)} onConfirm={() => void moveStarted()} />
  ) : null
  if (started && !canChangeFolder) {
    return (
      <>
        {runsOn}
        {fixed(<Folder size={12} strokeWidth={1.75} className="shrink-0" />, folderLabelText)}
        <span className="flex-1" />
        {syncSwitch}
        {dialog}
      </>
    )
  }
  const folders = thisComputer.folders.filter((path) => path !== thread.folder)
  return (
    <>
      {runsOn}
      <FolderMenu
        label={copying ? 'Copying folder…' : folderLabelText}
        disabled={busy || copying}
        items={[
          { key: 'none', title: 'No folder', selected: !thread.folder, onSelect: () => void onFolder(null) },
          ...(thread.folder ? [thread.folder, ...folders] : folders).map((path) => ({
            key: path, title: folderName(path), ...folderPlace({ source: 'mac', path }),
            selected: path === thread.folder, onSelect: () => void onFolder(path),
          })),
          ...(environmentId ? options?.folders ?? [] : []).map((option) => ({
            ...filesFolderRow(option),
            selected: false,
            onSelect: () => {
              setCopying(true)
              void onFilesFolder(option.fileId, environmentId!).finally(() => setCopying(false))
            },
          })),
        ]}
        onChoose={() => {
          // The system folder dialog; choosing a folder there is the person's consent to work in it.
          void bridge.call('localComputer.chooseFolder', undefined).then((chosen) => { if (chosen) void onFolder(chosen.path) }).catch(NOOP)
        }}
      />
      <span className="flex-1" />
      {syncSwitch}
      {dialog}
    </>
  )
}

/** Moving a thread with a folder on this computer to the cloud uploads the folder to Files first. */
function MoveFolderToCloudDialog({ open, folder, synced, onCancel, onConfirm }: {
  open: boolean
  folder: string
  synced: boolean
  onCancel(): void
  onConfirm(): void
}) {
  return (
    <ConfirmDialog
      isOpen={open}
      title="Move this thread to the cloud?"
      description={`The cloud can’t reach ${folder} on this computer, so it is synced to Files / ${folder} and the cloud thread works there.${synced ? '' : ' Sync turns on, so the thread’s messages come with it.'} The thread then continues in the cloud and is removed from this computer.`}
      confirmLabel="Sync folder and move"
      onCancel={onCancel}
      onConfirm={onConfirm}
    />
  )
}
