'use client'

import { useState } from 'react'
import { Folder, FolderPlus, Laptop, Loader2, Monitor, MousePointerClick, SquareTerminal } from 'lucide-react'
import { Button, Switch } from '@overlay/ui/primitives'
import { useDesktopBridge } from '@/components/desktop/DesktopProvider'
import { folderName } from '@/components/desktop/this-computer'
import { useThisComputer } from '@/components/desktop/useThisComputer'
import { PILL, StoryActions, StoryDone, StoryRow } from './StoryList'
import { storyError } from './StoryProviders'
import styles from './story.module.css'

/** The step for working on this computer, only in Overlay Desktop. */

export function StoryComputer({ workspaceId, onAnswer }: { workspaceId: string; onAnswer(connected: boolean): void }) {
  const computer = useThisComputer(workspaceId)
  const mac = useDesktopBridge()?.info.platform === 'darwin'
  const [error, setError] = useState<string | null>(null)
  const [keep, setKeep] = useState(true)
  const { status, bridge } = computer
  const attempt = async (work: () => Promise<unknown>, fallback: string) => {
    setError(null)
    try { await work() } catch (failure) { setError(storyError(failure, fallback)) }
  }
  const allow = (permission: 'accessibility' | 'screen_recording') => attempt(async () => {
    await bridge?.call('localComputer.requestPermission', { permission })
    await computer.refresh()
  }, 'Could not open System Settings.')
  const name = computer.name ?? 'This computer'
  const failure = error ? <p role="alert" className="text-xs text-destructive">{error}</p> : null

  if (!computer.environment) return <div className={styles.panel}>
    <div className={styles.list}>
      <StoryRow icon={<Folder size={18} strokeWidth={1.75} />} title="Work with your files" detail="Only in the folders you choose" />
      <StoryRow icon={<SquareTerminal size={18} strokeWidth={1.75} />} title="Run commands for you" detail="I ask before I run them" />
      <StoryRow icon={<Laptop size={18} strokeWidth={1.75} />} title="Work while you’re away" detail="You can message me from your phone or the web while this computer is awake" />
    </div>
    {failure}
    <StoryActions>
      <Button variant="ghost" size="sm" className={PILL} disabled={computer.busy} onClick={() => onAnswer(false)}>Not now</Button>
      <Button variant="primary" size="sm" className={PILL} disabled={computer.busy} onClick={() => void attempt(computer.connect, 'Couldn’t connect this computer.')}>
        {computer.busy ? <Loader2 className="size-3.5 animate-spin" /> : null}{computer.busy ? 'Connecting' : `Connect ${name}`}</Button>
    </StoryActions>
  </div>

  const short = (path: string) => <span className="font-mono">{status ? path.replace(status.homeDirectory, '~') : path}</span>
  const next = () => attempt(async () => {
    await bridge?.call('localComputer.setKeepAvailable', { enabled: keep })
    onAnswer(true)
  }, 'Could not save that.')
  return <div className={styles.panel}>
    <div className={styles.list}>
      <StoryRow icon={<Laptop size={18} strokeWidth={1.75} />} title={name} end={<StoryDone>Connected</StoryDone>} />
    </div>
    <p className={styles.label}>Folders I can use</p>
    <div className={styles.list}>
      <StoryRow icon={<Folder size={18} strokeWidth={1.75} />} title={status?.workFolder ? folderName(status.workFolder) : 'Overlay Files'} detail="Where I save what I make" end={<span className="text-xs text-muted-foreground">Always on</span>} />
      {computer.folders.map((path) => <StoryRow key={path} icon={<Folder size={18} strokeWidth={1.75} />} title={folderName(path)} detail={short(path)}
        end={<Button variant="ghost" size="sm" className={PILL} onClick={() => void attempt(() => computer.removeFolder(path), 'Could not remove that folder.')}>Remove</Button>} />)}
      <StoryRow icon={<FolderPlus size={18} strokeWidth={1.75} />} title="Add a folder" detail="Projects, documents, anything I should work on"
        end={<Button variant="secondary" size="sm" className={PILL} onClick={() => void attempt(computer.chooseFolder, 'Could not add that folder.')}>Choose</Button>} />
    </div>
    <p className={styles.label}>Optional</p>
    <div className={styles.list}>
      {mac ? <>
        <StoryRow icon={<Monitor size={18} strokeWidth={1.75} />} title="See the screen" detail="Allow Screen Recording in System Settings"
          end={status?.permissions.screenRecording ? <StoryDone>Allowed</StoryDone> : <Button variant="secondary" size="sm" className={PILL} onClick={() => void allow('screen_recording')}>Allow</Button>} />
        <StoryRow icon={<MousePointerClick size={18} strokeWidth={1.75} />} title="Click and type in apps" detail="Allow Accessibility in System Settings. I always ask first"
          end={status?.permissions.accessibility ? <StoryDone>Allowed</StoryDone> : <Button variant="secondary" size="sm" className={PILL} onClick={() => void allow('accessibility')}>Allow</Button>} />
      </> : null}
      <StoryRow icon={<Laptop size={18} strokeWidth={1.75} />} title="Stay connected when Overlay is closed" detail="While this computer is awake"
        end={<Switch checked={keep} onCheckedChange={setKeep} aria-label="Stay connected when Overlay is closed" />} />
    </div>
    {failure}
    <StoryActions><Button variant="primary" size="sm" className={PILL} disabled={computer.busy} onClick={() => void next()}>Continue</Button></StoryActions>
  </div>
}
