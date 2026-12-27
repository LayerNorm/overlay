'use client'

import { useState } from 'react'
import { Folder, FolderPlus, Laptop, Loader2, LockKeyhole, Monitor, MousePointerClick, SquareTerminal } from 'lucide-react'
import { Button, Switch } from '@overlay/ui/primitives'
import { useDesktopBridge } from '@/components/desktop/DesktopProvider'
import { LocalSetupList, useLocalSetupImport } from '@/components/desktop/LocalSetupList'
import { folderName } from '@/components/desktop/this-computer'
import { useThisComputer } from '@/components/desktop/useThisComputer'
import { StageButton, StageScreen } from '@/components/stage/Stage'
import { StoryDone, storyError, StoryRow } from './StoryProviders'
import styles from './story.module.css'

/** Onboarding's two screens that only Overlay Desktop has: other AI tools' settings, and working on this computer. */

export function StoryAgentContext({ workspaceId, onAnswer }: { workspaceId: string; onAnswer(): void }) {
  const { scan, picked, toggle, busy, error, result, importPicked } = useLocalSetupImport(workspaceId)
  if (!scan) return <StageScreen key="scan" title="Looking for your other AI tools" subtitle="Claude Code, Codex, Claude Desktop, Cursor and Gemini CLI.">
    <Loader2 className="mx-auto size-5 animate-spin text-muted-foreground motion-reduce:animate-none" aria-label="Looking" />
  </StageScreen>
  if (!scan.apps.length) return <StageScreen key="none" title="No other AI tools here" subtitle="If you set one up later, import it from Settings.">
    <StageButton variant="primary" onClick={onAnswer}>Continue</StageButton>
  </StageScreen>
  const items = scan.apps.flatMap((app) => app.items).filter((item) => item.importable)
  // Coming back to this step after an import: there is nothing left to choose.
  const done = items.length > 0 && items.every((item) => item.imported)
  const run = async () => { if (await importPicked()) onAnswer() }
  return <StageScreen key="found" title="I found your other AI tools" subtitle="Bring their instructions, skills and connections with you." wide error={error}>
    <LocalSetupList scan={scan} picked={picked} busy={busy} onToggle={toggle} startCollapsed className="mb-4 rounded-[20px] border-0 bg-(--soft-group) text-left" />
    <p className={styles.note}><LockKeyhole className="mt-px size-3.5 shrink-0" aria-hidden />I copy only what you tick, and nothing on this computer changes.</p>
    {result?.failed.length ? <p role="alert" className={styles.problem}>
      Imported {result.imported.length}. {result.failed.map((item) => `${item.name}: ${item.error}`).join(' ')}</p> : null}
    {done && !busy ? <StageButton variant="primary" onClick={onAnswer}>Continue</StageButton> : <>
      <StageButton variant="primary" disabled={busy || !picked.size} onClick={() => void run()}>
        {busy ? <Loader2 className="animate-spin motion-reduce:animate-none" /> : null}{busy ? 'Bringing them over' : result?.failed.length ? 'Try again' : 'Bring them over'}</StageButton>
      <StageButton variant="ghost" disabled={busy} onClick={onAnswer}>{result?.imported.length ? 'Continue without the rest' : 'Skip for now'}</StageButton>
    </>}
  </StageScreen>
}

export function StoryComputer({ workspaceId, onAnswer }: { workspaceId: string; onAnswer(): void }) {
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
  const failure = error ? <p role="alert" className={styles.problem}>{error}</p> : null

  if (!computer.environment) return <>
    <div className={styles.list}>
      <StoryRow icon={<Folder size={17} />} title="Work with your files" detail="Only in the folders you choose" />
      <StoryRow icon={<SquareTerminal size={17} />} title="Run commands for you" detail="I ask before I run them" />
      <StoryRow icon={<Laptop size={17} />} title="Work while you’re away" detail="You can message me from your phone or the web while this computer is awake" />
    </div>
    {failure}
    <StageButton variant="primary" disabled={computer.busy} onClick={() => void attempt(computer.connect, 'Couldn’t connect this computer.')}>
      {computer.busy ? <Loader2 className="animate-spin motion-reduce:animate-none" /> : null}{computer.busy ? 'Connecting' : 'Allow'}</StageButton>
    <StageButton variant="ghost" disabled={computer.busy} onClick={onAnswer}>Not now</StageButton>
  </>

  const short = (path: string) => <span className="font-mono">{status ? path.replace(status.homeDirectory, '~') : path}</span>
  const next = () => attempt(async () => {
    await bridge?.call('localComputer.setKeepAvailable', { enabled: keep })
    onAnswer()
  }, 'Could not save that.')
  return <>
    <div className={styles.list}>
      <StoryRow icon={<Laptop size={17} />} title={name} end={<StoryDone>Connected</StoryDone>} />
    </div>
    <p className={styles.label}>Folders I can use</p>
    <div className={styles.list}>
      <StoryRow icon={<Folder size={17} />} title={status?.workFolder ? folderName(status.workFolder) : 'Overlay Files'} detail="Where I save what I make" end={<span className="text-xs text-muted-foreground">Always on</span>} />
      {computer.folders.map((path) => <StoryRow key={path} icon={<Folder size={17} />} title={folderName(path)} detail={short(path)}
        end={<Button variant="ghost" size="sm" className="rounded-full" onClick={() => void attempt(() => computer.removeFolder(path), 'Could not remove that folder.')}>Remove</Button>} />)}
      <StoryRow icon={<FolderPlus size={17} />} title="Add a folder" detail="Projects, documents, anything I should work on"
        end={<Button variant="secondary" size="sm" className="rounded-full" onClick={() => void attempt(computer.chooseFolder, 'Could not add that folder.')}>Choose</Button>} />
    </div>
    <p className={styles.label}>Optional</p>
    <div className={styles.list}>
      {mac ? <>
        <StoryRow icon={<Monitor size={17} />} title="See the screen" detail="Allow Screen Recording in System Settings"
          end={status?.permissions.screenRecording ? <StoryDone>Allowed</StoryDone> : <Button variant="secondary" size="sm" className="rounded-full" onClick={() => void allow('screen_recording')}>Allow</Button>} />
        <StoryRow icon={<MousePointerClick size={17} />} title="Click and type in apps" detail="Allow Accessibility in System Settings. I always ask first"
          end={status?.permissions.accessibility ? <StoryDone>Allowed</StoryDone> : <Button variant="secondary" size="sm" className="rounded-full" onClick={() => void allow('accessibility')}>Allow</Button>} />
      </> : null}
      <StoryRow icon={<Laptop size={17} />} title="Stay connected when Overlay is closed" detail="While this computer is awake"
        end={<Switch checked={keep} onCheckedChange={setKeep} aria-label="Stay connected when Overlay is closed" />} />
    </div>
    {failure}
    <StageButton variant="primary" disabled={computer.busy} onClick={() => void next()}>Continue</StageButton>
  </>
}
