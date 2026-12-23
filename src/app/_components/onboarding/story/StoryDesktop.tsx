'use client'

import { useState } from 'react'
import { Folder, FolderPlus, Laptop, Loader2, LockKeyhole, Monitor, MousePointerClick, SquareTerminal } from 'lucide-react'
import { Button, Switch } from '@overlay/ui/primitives'
import { useDesktopBridge } from '@/components/desktop/DesktopProvider'
import { LocalSetupList, useLocalSetupImport } from '@/components/desktop/LocalSetupList'
import { folderName } from '@/components/desktop/this-computer'
import { useThisComputer } from '@/components/desktop/useThisComputer'
import { StoryDone, storyError, StoryRow } from './StoryProviders'
import styles from './story.module.css'

/** The story's two chapters that only Overlay Desktop has: other AI tools' settings, and working on this computer. */

export function StoryAgentContext({ workspaceId, onAnswer }: { workspaceId: string; onAnswer(imported: number): void }) {
  const { scan, picked, toggle, busy, error, result, importPicked } = useLocalSetupImport(workspaceId)
  if (!scan) return <p role="status" className="flex items-center gap-2 text-[13px] text-muted-foreground"><Loader2 className="size-3.5 animate-spin" />Looking for Claude Code, Codex, Claude Desktop, Cursor and Gemini CLI</p>
  if (!scan.apps.length) return <div className="flex flex-col items-start gap-3">
    <p className="text-[13px] text-muted-foreground">I didn’t find any. If you set one up later, import it from Settings → Import.</p>
    <Button variant="primary" size="sm" onClick={() => onAnswer(0)}>Continue</Button>
  </div>
  const total = picked.size
  const items = scan.apps.flatMap((app) => app.items).filter((item) => item.importable)
  // Coming back to this step after an import: there is nothing left to choose.
  const done = items.length > 0 && items.every((item) => item.imported)
  const run = async () => { if (await importPicked()) onAnswer(total) }
  return <div className="flex flex-col gap-3">
    <LocalSetupList scan={scan} picked={picked} busy={busy} onToggle={toggle} startCollapsed />
    <p className="flex gap-2 text-xs text-muted-foreground"><LockKeyhole className="mt-px size-3.5 shrink-0" aria-hidden />I only read these settings. What you tick is copied to your workspace, and nothing on this computer changes.</p>
    {result?.failed.length ? <p role="alert" className="text-xs text-destructive">
      Imported {result.imported.length}. {result.failed.map((item) => `${item.name}: ${item.error}`).join(' ')}</p> : null}
    {error ? <p role="alert" className="text-xs text-destructive">{error}</p> : null}
    {done && !busy ? <div><Button variant="primary" size="sm" onClick={() => onAnswer(items.length)}>Continue</Button></div> : <div className="flex items-center gap-2">
      <Button variant="primary" size="sm" disabled={busy || !total} onClick={() => void run()}>{busy ? <Loader2 className="size-3.5 animate-spin" /> : null}
        {busy ? `Importing ${total} ${total === 1 ? 'item' : 'items'}` : `${result?.failed.length ? 'Retry' : 'Import'} ${total} ${total === 1 ? 'item' : 'items'}`}</Button>
      <Button variant="ghost" size="sm" disabled={busy} onClick={() => onAnswer(result?.imported.length ?? 0)}>{result?.imported.length ? 'Continue without them' : 'Skip for now'}</Button>
    </div>}
  </div>
}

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

  if (!computer.environment) return <div className="flex flex-col gap-3">
    <div className={styles.list}>
      <StoryRow icon={<Folder size={15} />} title="Work with your files" detail="Only in the folders you choose" />
      <StoryRow icon={<SquareTerminal size={15} />} title="Run commands for you" detail="I ask before I run them" />
      <StoryRow icon={<Laptop size={15} />} title="Work while you’re away" detail="You can message me from your phone or the web while this computer is awake" />
    </div>
    {failure}
    <div className="flex items-center gap-2">
      <Button variant="primary" size="sm" disabled={computer.busy} onClick={() => void attempt(computer.connect, 'Couldn’t connect this computer.')}>
        {computer.busy ? <Loader2 className="size-3.5 animate-spin" /> : null}{computer.busy ? 'Connecting' : `Connect ${name}`}</Button>
      <Button variant="ghost" size="sm" disabled={computer.busy} onClick={() => onAnswer(false)}>Not now</Button>
    </div>
  </div>

  const short = (path: string) => <span className="font-mono">{status ? path.replace(status.homeDirectory, '~') : path}</span>
  const next = () => attempt(async () => {
    await bridge?.call('localComputer.setKeepAvailable', { enabled: keep })
    onAnswer(true)
  }, 'Could not save that.')
  return <div className="flex flex-col gap-3">
    <div className={styles.list}>
      <StoryRow icon={<Laptop size={15} />} title={name} end={<StoryDone>Connected</StoryDone>} />
    </div>
    <p className={styles.label}>Folders I can use</p>
    <div className={styles.list}>
      <StoryRow icon={<Folder size={15} />} title={status?.workFolder ? folderName(status.workFolder) : 'Overlay Files'} detail="Where I save what I make" end={<span className="text-xs text-muted-foreground">Always on</span>} />
      {computer.folders.map((path) => <StoryRow key={path} icon={<Folder size={15} />} title={folderName(path)} detail={short(path)}
        end={<Button variant="ghost" size="xs" onClick={() => void attempt(() => computer.removeFolder(path), 'Could not remove that folder.')}>Remove</Button>} />)}
      <StoryRow icon={<FolderPlus size={15} />} title="Add a folder" detail="Projects, documents, anything I should work on"
        end={<Button variant="outline" size="xs" onClick={() => void attempt(computer.chooseFolder, 'Could not add that folder.')}>Choose</Button>} />
    </div>
    <p className={styles.label}>Optional</p>
    <div className={styles.list}>
      {mac ? <>
        <StoryRow icon={<Monitor size={15} />} title="See the screen" detail="Allow Screen Recording in System Settings"
          end={status?.permissions.screenRecording ? <StoryDone>Allowed</StoryDone> : <Button variant="outline" size="xs" onClick={() => void allow('screen_recording')}>Allow</Button>} />
        <StoryRow icon={<MousePointerClick size={15} />} title="Click and type in apps" detail="Allow Accessibility in System Settings. I always ask first"
          end={status?.permissions.accessibility ? <StoryDone>Allowed</StoryDone> : <Button variant="outline" size="xs" onClick={() => void allow('accessibility')}>Allow</Button>} />
      </> : null}
      <StoryRow icon={<Laptop size={15} />} title="Stay connected when Overlay is closed" detail="While this computer is awake"
        end={<Switch checked={keep} onCheckedChange={setKeep} aria-label="Stay connected when Overlay is closed" />} />
    </div>
    {failure}
    <div><Button variant="primary" size="sm" disabled={computer.busy} onClick={() => void next()}>Continue</Button></div>
  </div>
}
