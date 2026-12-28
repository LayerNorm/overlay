'use client'

import { useMemo, useState } from 'react'
import { Loader2, LockKeyhole, SlidersHorizontal } from 'lucide-react'
import { Button } from '@overlay/ui/primitives'
import { EXPORT_FILE_SOURCES, IMPORTED_CHAT_SOURCE_NAMES, type ComputerChatSource } from '@overlay/desktop-bridge/imported-chats'
import { useLocalSetupImport } from '@/components/desktop/LocalSetupList'
import { Tick } from '@/features/chat-import/components/ChatPickerDialog'
import { ExportFiles } from '@/features/chat-import/components/ExportFiles'
import { ImportedAppLogo } from '@/features/chat-import/components/ImportedAppLogo'
import { useComputerImport } from '@/features/chat-import/hooks/useComputerImport'
import { useExportImport } from '@/features/chat-import/hooks/useExportImport'
import { COMPUTER_APPS, plural } from '@/features/chat-import/lib/apps'
import { listNames, type Answers } from './story-content'
import { PILL, StoryActions, StoryRow } from './StoryList'
import styles from './story.module.css'

/** The steps for bringing chats over (internal/develop/chat-import.md). Both can be skipped. */

export function StoryExports({ workspaceId, onAnswer }: { workspaceId: string; onAnswer(value: Answers['exports']): void }) {
  const imports = useExportImport(workspaceId)
  const chatsFrom = (source: string) => imports.overview?.sources.find((entry) => entry.source === source)?.chats ?? 0
  const imported = EXPORT_FILE_SOURCES.reduce((total, source) => total + chatsFrom(source), 0)
  const waiting = EXPORT_FILE_SOURCES.filter((source) => !chatsFrom(source) && imports.overview?.requests.some((entry) => entry.source === source))
  const started = Boolean(imported || waiting.length)
  return <div className={styles.panel}>
    <ExportFiles imports={imports} />
    <p className={styles.fine}><LockKeyhole aria-hidden />Your file is opened on this device. Only the chats you choose are copied, and only you can see them.</p>
    <StoryActions><Button variant={started ? 'primary' : 'ghost'} size="sm" className={PILL} disabled={Boolean(imports.reading || imports.saving)}
      onClick={() => onAnswer({ imported, waiting: waiting.map((source) => IMPORTED_CHAT_SOURCE_NAMES[source]) })}>{started ? 'Continue' : 'Skip for now'}</Button></StoryActions>
  </div>
}

const RECENT_MS = 30 * 86_400_000

/** In the desktop app: recent Codex and Claude Code chats, and other AI tools' settings, on this computer. */
export function StoryAgentContext({ workspaceId, onAnswer }: { workspaceId: string; onAnswer(value: Answers['import']): void }) {
  const setup = useLocalSetupImport(workspaceId)
  const chats = useComputerImport(workspaceId)
  const [left, setLeft] = useState<ReadonlySet<ComputerChatSource>>(new Set())
  const [settingsOn, setSettingsOn] = useState(true)
  const [broughtChats, setBroughtChats] = useState(0)
  const [openedAt] = useState(() => Date.now())
  const { scan, picked, result } = setup
  const apps = useMemo(() => COMPUTER_APPS.flatMap((source) => {
    const all = (chats.found ?? []).filter((chat) => chat.source === source)
    const recent = all.filter((chat) => !chat.imported && openedAt - chat.updatedAt <= RECENT_MS)
    return recent.length ? [{ source, total: all.length, recent: recent.map((chat) => chat.id) }] : []
  }), [chats.found, openedAt])

  const skip = () => onAnswer({ chats: broughtChats, settings: Boolean(result?.imported.length) })
  if (!scan || (chats.available && !chats.found)) return <Looking />
  const items = scan.apps.flatMap((app) => app.items).filter((item) => item.importable)
  const settingsDone = items.every((item) => item.imported)
  const busy = setup.busy || Boolean(chats.saving)
  if (!apps.length && settingsDone && !busy) {
    // Coming back to this step after an import: there is nothing left to choose.
    const before = (chats.found ?? []).filter((chat) => chat.imported).length
    return <NothingLeft found={Boolean(items.length || before)} onAnswer={() => onAnswer({ chats: before, settings: items.length > 0 })} />
  }
  const chosen = apps.filter((app) => !left.has(app.source)).flatMap((app) => app.recent)
  const withSettings = settingsOn && !settingsDone && picked.size > 0
  const failed = Boolean(result?.failed.length)
  const run = async () => {
    const settingsIn = withSettings ? await setup.importPicked() : true
    const chatsIn = await chats.importChats(chosen, { quiet: true })
    if (settingsIn && chatsIn) onAnswer({ chats: broughtChats + chosen.length, settings: withSettings || Boolean(result?.imported.length) })
    else if (chatsIn) setBroughtChats(broughtChats + chosen.length)
  }
  const from = scan.apps.filter((app) => app.items.some((item) => picked.has(item.id))).map((app) => app.name)
  const label = chosen.length ? `Import ${plural(chosen.length, 'chat')}${withSettings ? ' and settings' : ''}` : 'Import settings'

  return <div className={styles.panel}>
    {apps.length ? <>
      <p className={styles.label}>Chats from the last 30 days</p>
      <div className={styles.list}>
        {apps.map((app) => <CheckRow key={app.source} on={!left.has(app.source)} disabled={busy} onToggle={() => setLeft((current) => toggled(current, app.source))}
          icon={<ImportedAppLogo source={app.source} size={20} />} title={IMPORTED_CHAT_SOURCE_NAMES[app.source]} detail={`${plural(app.recent.length, 'chat')} of ${app.total.toLocaleString('en-US')}`} />)}
      </div>
    </> : null}
    {items.length && !settingsDone ? <>
      <p className={styles.label}>Settings</p>
      <div className={styles.list}>
        <CheckRow on={settingsOn} disabled={busy} onToggle={() => setSettingsOn(!settingsOn)} icon={<SlidersHorizontal size={18} strokeWidth={1.75} />}
          title="Instructions, skills and MCP servers" detail={picked.size ? `${plural(picked.size, 'item')} from ${listNames(from)}` : 'Choose them in Settings → Import'} />
      </div>
    </> : null}
    <p className={styles.fine}><LockKeyhole aria-hidden />{apps.length
      ? 'These chats stay on this computer, and the originals don’t change. Older ones are in Settings → Import.'
      : 'I copy only what you pick, and nothing on this computer changes.'}</p>
    {setup.error ? <p role="alert" className={styles.problem}>{setup.error}</p> : null}
    {failed && result ? <p role="alert" className={styles.problem}>Imported {result.imported.length}. {result.failed.map((item) => `${item.name}: ${item.error}`).join(' ')}</p> : null}
    <ImportButtons busy={busy} failed={failed} label={label} disabled={!(chosen.length || withSettings)} onImport={() => void run()} onSkip={skip} />
  </div>
}

function toggled<T>(set: ReadonlySet<T>, item: T): ReadonlySet<T> {
  const next = new Set(set)
  if (!next.delete(item)) next.add(item)
  return next
}

function Looking() {
  return <p role="status" className="flex items-center gap-2 text-[13px] text-muted-foreground"><Loader2 className="size-3.5 animate-spin motion-reduce:animate-none" />Looking for Claude Code, Codex, Claude Desktop, Cursor and Gemini CLI</p>
}

function NothingLeft({ found, onAnswer }: { found: boolean; onAnswer(): void }) {
  return <div className={styles.panel}>
    <p className="text-right text-[13px] text-muted-foreground">{found ? 'You already brought these over. Older chats are in Settings → Import.' : 'I didn’t find any. If you set one up later, import it from Settings → Import.'}</p>
    <StoryActions><Button variant="primary" size="sm" className={PILL} onClick={onAnswer}>Continue</Button></StoryActions>
  </div>
}

function ImportButtons({ busy, failed, label, disabled, onImport, onSkip }: {
  busy: boolean; failed: boolean; label: string; disabled: boolean; onImport(): void; onSkip(): void
}) {
  return <StoryActions>
    <Button variant="ghost" size="sm" className={PILL} disabled={busy} onClick={onSkip}>{failed ? 'Continue without the rest' : 'Skip for now'}</Button>
    <Button variant="primary" size="sm" className={PILL} disabled={busy || disabled} onClick={onImport}>
      {busy ? <Loader2 className="size-3.5 animate-spin motion-reduce:animate-none" /> : null}{busy ? 'Bringing them over' : failed ? 'Try again' : label}</Button>
  </StoryActions>
}

function CheckRow({ on, disabled, onToggle, ...row }: { on: boolean; disabled: boolean; onToggle(): void } & Pick<Parameters<typeof StoryRow>[0], 'icon' | 'title' | 'detail'>) {
  // overlay:button-style: The whole row is the checkbox, like the other onboarding choices.
  return <Button variant="ghost" role="checkbox" aria-checked={on} disabled={disabled} onClick={onToggle}
    className="block h-auto w-full rounded-none p-0 text-left font-normal text-foreground hover:bg-(--surface-subtle)">
    <StoryRow {...row} end={<Tick state={on} />} />
  </Button>
}
