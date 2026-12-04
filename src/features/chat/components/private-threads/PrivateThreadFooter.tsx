'use client'

import type { ReactNode } from 'react'
import { useRouter } from 'next/navigation'
import { Folder, Laptop } from 'lucide-react'
import type { DesktopBridge } from '@overlay/desktop-bridge'
import { useThisComputer } from '@/components/desktop/useThisComputer'
import { folderName } from '@/components/desktop/this-computer'
import { FolderMenu, folderPlace, RunsOnMenu } from '../ComposerMenus'
import { SyncSwitch } from './CloudSyncChoice'
import type { LocalThread } from './private-thread-types'
import type { useLocalThreadSync } from './useLocalThreadSync'
import { usePrivateThreadSwitch } from './usePrivateThreadSwitch'

const NOOP = () => {}

/**
 * Where the thread runs, its folder and the Sync switch, under the message box. Where it runs and its folder are fixed
 * after the first message; Sync can be turned on or off at any time.
 */
export function PrivateThreadFooter({ bridge, thread, started, busy, sync, onFolder }: {
  bridge: DesktopBridge
  thread: LocalThread
  started: boolean
  busy: boolean
  sync: ReturnType<typeof useLocalThreadSync>
  onFolder(folder: string | null): void | Promise<void>
}) {
  const router = useRouter()
  const thisComputer = useThisComputer(thread.workspaceId)
  const switcher = usePrivateThreadSwitch(thread.workspaceId)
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
  if (started) {
    return (
      <>
        {fixed(<Laptop size={12} strokeWidth={1.75} className="shrink-0" />, 'This computer')}
        {fixed(<Folder size={12} strokeWidth={1.75} className="shrink-0" />, folderLabelText)}
        <span className="flex-1" />
        {syncSwitch}
      </>
    )
  }
  const folders = thisComputer.folders.filter((path) => path !== thread.folder)
  return (
    <>
      <RunsOnMenu
        label="This computer"
        local
        disabled={busy || switcher.switching}
        computerName={thisComputer.name}
        canRunHere
        hasCloud
        onThisComputer={NOOP}
        onCloud={() => void switcher.moveToCloud({ agentId: thread.agentId, threadId: thread.id })}
        onSettings={() => router.push('/app/settings?section=computers')}
      />
      <FolderMenu
        label={folderLabelText}
        disabled={busy}
        items={[
          { key: 'none', title: 'No folder', selected: !thread.folder, onSelect: () => void onFolder(null) },
          ...(thread.folder ? [thread.folder, ...folders] : folders).map((path) => ({
            key: path, title: folderName(path), ...folderPlace({ source: 'mac', path }),
            selected: path === thread.folder, onSelect: () => void onFolder(path),
          })),
        ]}
        onChoose={() => {
          // The system folder dialog; choosing a folder there is the person's consent to work in it.
          void bridge.call('localComputer.chooseFolder', undefined).then((chosen) => { if (chosen) void onFolder(chosen.path) }).catch(NOOP)
        }}
      />
      <span className="flex-1" />
      {syncSwitch}
    </>
  )
}
