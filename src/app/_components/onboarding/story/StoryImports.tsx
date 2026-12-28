'use client'

import { useMemo, useState } from 'react'
import { Loader2, LockKeyhole, SlidersHorizontal } from 'lucide-react'
import { Button } from '@overlay/ui/primitives'
import { IMPORTED_CHAT_SOURCE_NAMES, type ComputerChatSource } from '@overlay/desktop-bridge/imported-chats'
import { useLocalSetupImport } from '@/components/desktop/LocalSetupList'
import { StageButton, StageScreen } from '@/components/stage/Stage'
import { Tick } from '@/features/chat-import/components/ChatPickerDialog'
import { ExportFiles } from '@/features/chat-import/components/ExportFiles'
import { ImportedAppLogo } from '@/features/chat-import/components/ImportedAppLogo'
import { useComputerImport } from '@/features/chat-import/hooks/useComputerImport'
import { useExportImport } from '@/features/chat-import/hooks/useExportImport'
import { COMPUTER_APPS, plural } from '@/features/chat-import/lib/apps'
import { StoryRow } from './StoryProviders'
import styles from './story.module.css'

/** Onboarding's screens for bringing chats over (internal/develop/chat-import.md). Both can be skipped. */

export function StoryExports({ workspaceId, onAnswer }: { workspaceId: string; onAnswer(): void }) {
  const imports = useExportImport(workspaceId)
  const started = Boolean(imports.overview?.sources.length || imports.overview?.requests.length)
  return <StageScreen title="Want to bring your old chats too?" subtitle="Each app has to prepare a file first, so start it now and add it when it arrives." wide>
    <div className="mb-4"><ExportFiles imports={imports} /></div>
    <p className={styles.note}><LockKeyhole className="mt-px size-3.5 shrink-0" aria-hidden />Your file is opened on this device. Only the chats you choose are copied, and only you can see them.</p>
    <StageButton variant={started ? 'primary' : 'ghost'} disabled={Boolean(imports.reading || imports.saving)} onClick={onAnswer}>{started ? 'Continue' : 'Skip for now'}</StageButton>
  </StageScreen>
}

const RECENT_MS = 30 * 86_400_000

/** In the desktop app: recent Codex and Claude Code chats, and other AI tools' settings, on this computer. */
export function StoryAgentContext({ workspaceId, onAnswer }: { workspaceId: string; onAnswer(): void }) {
  const setup = useLocalSetupImport(workspaceId)
  const chats = useComputerImport(workspaceId)
  const [left, setLeft] = useState<ReadonlySet<ComputerChatSource>>(new Set())
  const [settingsOn, setSettingsOn] = useState(true)
  const [openedAt] = useState(() => Date.now())
  const { scan, picked, result } = setup
  const apps = useMemo(() => COMPUTER_APPS.flatMap((source) => {
    const all = (chats.found ?? []).filter((chat) => chat.source === source)
    const recent = all.filter((chat) => !chat.imported && openedAt - chat.updatedAt <= RECENT_MS)
    return recent.length ? [{ source, total: all.length, recent: recent.map((chat) => chat.id) }] : []
  }), [chats.found, openedAt])

  if (!scan || (chats.available && !chats.found)) return <Looking />
  const items = scan.apps.flatMap((app) => app.items).filter((item) => item.importable)
  if (!apps.length && !items.length) return <NothingHere onAnswer={onAnswer} />
  // Coming back to this step after an import: there is nothing left to choose.
  const settingsDone = items.every((item) => item.imported)
  const busy = setup.busy || Boolean(chats.saving)
  const chosen = apps.filter((app) => !left.has(app.source)).flatMap((app) => app.recent)
  const withSettings = settingsOn && !settingsDone && picked.size > 0
  const failed = Boolean(result?.failed.length)
  const run = async () => {
    const settingsIn = withSettings ? await setup.importPicked() : true
    const chatsIn = await chats.importChats(chosen, { quiet: true })
    if (settingsIn && chatsIn) onAnswer()
  }
  const from = scan.apps.filter((app) => app.items.some((item) => picked.has(item.id))).map((app) => app.name)
  const label = chosen.length ? `Import ${plural(chosen.length, 'chat')}${withSettings ? ' and settings' : ''}` : 'Import settings'

  return <StageScreen key="found" title="I can also bring over the AI tools on this computer" subtitle="Pick the chats and settings you want me to have." wide error={setup.error}>
    {apps.length ? <>
      <p className={styles.label}>Chats from the last 30 days</p>
      <div className={styles.list}>
        {apps.map((app) => <CheckRow key={app.source} on={!left.has(app.source)} disabled={busy} onToggle={() => setLeft((current) => toggled(current, app.source))}
          icon={<ImportedAppLogo source={app.source} size={16} />} title={IMPORTED_CHAT_SOURCE_NAMES[app.source]} detail={`${plural(app.recent.length, 'chat')} of ${app.total.toLocaleString('en-US')}`} />)}
      </div>
    </> : null}
    {items.length && !settingsDone ? <>
      <p className={styles.label}>Settings</p>
      <div className={styles.list}>
        <CheckRow on={settingsOn} disabled={busy} onToggle={() => setSettingsOn(!settingsOn)} icon={<SlidersHorizontal size={16} />}
          title="Instructions, skills and MCP servers" detail={picked.size ? `${plural(picked.size, 'item')} from ${listNames(from)}` : 'Choose them in Settings → Import'} />
      </div>
    </> : null}
    <p className={styles.note}><LockKeyhole className="mt-px size-3.5 shrink-0" aria-hidden />{apps.length
      ? 'These chats stay on this computer, and the originals don’t change. Older ones are in Settings → Import.'
      : 'I copy only what you pick, and nothing on this computer changes.'}</p>
    {failed && result ? <p role="alert" className={styles.problem}>Imported {result.imported.length}. {result.failed.map((item) => `${item.name}: ${item.error}`).join(' ')}</p> : null}
    {!apps.length && settingsDone && !busy ? <StageButton variant="primary" onClick={onAnswer}>Continue</StageButton>
      : <ImportButtons busy={busy} failed={failed} label={label} disabled={!(chosen.length || withSettings)} onImport={() => void run()} onSkip={onAnswer} />}
  </StageScreen>
}

function toggled<T>(set: ReadonlySet<T>, item: T): ReadonlySet<T> {
  const next = new Set(set)
  if (!next.delete(item)) next.add(item)
  return next
}

function Looking() {
  return <StageScreen key="scan" title="Looking for your other AI tools" subtitle="Claude Code, Codex, Claude Desktop, Cursor and Gemini CLI.">
    <Loader2 className="mx-auto size-5 animate-spin text-muted-foreground motion-reduce:animate-none" aria-label="Looking" />
  </StageScreen>
}

function NothingHere({ onAnswer }: { onAnswer(): void }) {
  return <StageScreen key="none" title="No other AI tools here" subtitle="If you set one up later, import it from Settings.">
    <StageButton variant="primary" onClick={onAnswer}>Continue</StageButton>
  </StageScreen>
}

function ImportButtons({ busy, failed, label, disabled, onImport, onSkip }: {
  busy: boolean; failed: boolean; label: string; disabled: boolean; onImport(): void; onSkip(): void
}) {
  return <>
    <StageButton variant="primary" disabled={busy || disabled} onClick={onImport}>
      {busy ? <Loader2 className="animate-spin motion-reduce:animate-none" /> : null}{busy ? 'Bringing them over' : failed ? 'Try again' : label}</StageButton>
    <StageButton variant="ghost" disabled={busy} onClick={onSkip}>{failed ? 'Continue without the rest' : 'Skip for now'}</StageButton>
  </>
}

function listNames(names: string[]): string {
  return names.length < 2 ? names.join('') : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`
}

function CheckRow({ on, disabled, onToggle, ...row }: { on: boolean; disabled: boolean; onToggle(): void } & Pick<Parameters<typeof StoryRow>[0], 'icon' | 'title' | 'detail'>) {
  // overlay:button-style: The whole row is the checkbox, like the other onboarding choices.
  return <Button variant="ghost" role="checkbox" aria-checked={on} disabled={disabled} onClick={onToggle}
    className="block h-auto w-full rounded-none p-0 text-left font-normal text-foreground hover:bg-(--surface-subtle)">
    <StoryRow {...row} end={<Tick state={on} />} />
  </Button>
}
