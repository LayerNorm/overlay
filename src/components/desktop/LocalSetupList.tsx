'use client'

import { useCallback, useEffect, useState } from 'react'
import { ChevronDown, CircleCheck } from 'lucide-react'
import { cn } from '@overlay/ui'
import { Button } from '@overlay/ui/primitives'
import { ProviderLogo } from '@overlay/ui/ai'
import type { DesktopBridge, LocalSetupImportResult, LocalSetupItem, LocalSetupScan } from '@overlay/desktop-bridge'
import { DEFAULT_MODEL_ID } from '@/shared/ai/gateway/model-types'
import { AGENT_TOOL_PRESETS, toolIdsForEnabledGroups } from '@/shared/agents/tool-groups'
import { Tick } from './Tick'
import { useDesktopBridge } from './DesktopProvider'

/**
 * What other AI tools keep on this computer (Claude Code, Codex, Claude Desktop, Cursor, Gemini CLI), as found by the
 * desktop app's `localSetup` scan, with a tick per item. Used by the onboarding story and by
 * Settings → Import. The desktop app reads the ticked items again and imports them; their contents never pass here.
 */

const APP_LOGOS: Record<string, string> = {
  claude_code: '/assets/svg/landing/claude.svg', claude_desktop: '/assets/svg/landing/claude.svg',
  codex: '/assets/svg/landing/openai.svg', cursor: '/assets/svg/landing/cursor.svg',
}
const EMPTY_SCAN: LocalSetupScan = { apps: [], shellKeys: [] }

function AppLogo({ id }: { id: string }) {
  if (id === 'gemini_cli') return <ProviderLogo provider="google" size={18} />
  // Monochrome marks follow the theme.
  // eslint-disable-next-line @next/next/no-img-element
  return <img src={APP_LOGOS[id]} alt="" className={`size-[18px] ${id === 'codex' || id === 'cursor' ? 'dark:invert' : ''}`} />
}

/** Everything that can come over starts ticked, except servers that send a token (a choice) and what is already in. */
const startsTicked = (item: LocalSetupItem) => item.importable && !item.imported && !item.detail.includes('header token')

/** The scan, the ticks and the import, for one workspace. */
export function useLocalSetupImport(workspaceId: string | null | undefined) {
  const desktop = useDesktopBridge()
  const bridge: DesktopBridge | null = desktop?.info.capabilities.includes('localSetup') ? desktop.bridge : null
  const [scan, setScan] = useState<LocalSetupScan | null>(null)
  const [picked, setPicked] = useState<Set<string>>(new Set())
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [result, setResult] = useState<LocalSetupImportResult | null>(null)

  const rescan = useCallback(async () => {
    if (!bridge || !workspaceId) return
    try {
      // Desktop releases before Settings → Import take no argument and refuse one; they scan without import marks.
      const value = await bridge.call('localSetup.scan', { workspaceId })
        .catch(() => bridge.call('localSetup.scan', undefined))
      setScan(value)
      setPicked(new Set(value.apps.flatMap((app) => app.items.filter(startsTicked).map((item) => item.id))))
    } catch {
      setScan(EMPTY_SCAN)
    }
  }, [bridge, workspaceId])

  useEffect(() => { void rescan() }, [rescan])

  const toggle = useCallback((ids: readonly string[], on: boolean) => setPicked((current) => {
    const next = new Set(current)
    for (const id of ids) {
      if (on) next.add(id)
      else next.delete(id)
    }
    return next
  }), [])

  /** Imports the ticked items; true when all of them came over. Failed ones stay ticked for a retry. */
  const importPicked = useCallback(async (): Promise<boolean> => {
    if (!bridge || !workspaceId || !picked.size) return true
    setBusy(true)
    setError(null)
    try {
      const done = await bridge.call('localSetup.import', {
        workspaceId, itemIds: [...picked],
        // New agents start like any agent made in the web app.
        agentDefaults: { modelId: DEFAULT_MODEL_ID, allowedToolIds: toolIdsForEnabledGroups(new Set(AGENT_TOOL_PRESETS.everything.filter((group) => group !== 'computer'))) },
      })
      setResult(done)
      // Shows what came over as imported; what failed is still offered, ticked.
      await rescan()
      return !done.failed.length
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Could not import. Try again.')
      return false
    } finally {
      setBusy(false)
    }
  }, [bridge, picked, rescan, workspaceId])

  return { available: Boolean(bridge), scan, picked, toggle, busy, error, result, importPicked, rescan }
}

const KINDS = [
  { kinds: ['instructions'], title: 'Instructions', one: 'Instructions', many: 'Instructions' },
  { kinds: ['skill'], title: 'Skills', one: 'skill', many: 'skills' },
  { kinds: ['agent'], title: 'Agents', one: 'agent', many: 'agents' },
  { kinds: ['mcp_remote', 'mcp_local'], title: 'MCP servers', one: 'MCP server', many: 'MCP servers' },
] as const satisfies readonly { kinds: readonly LocalSetupItem['kind'][]; title: string; one: string; many: string }[]

const byKind = (items: readonly LocalSetupItem[]) => KINDS.map(kind => ({
  ...kind, items: items.filter(item => (kind.kinds as readonly string[]).includes(item.kind)),
})).filter(kind => kind.items.length)

/** "Instructions, 8 skills, 1 agent, 1 MCP server" */
export function setupSummary(items: readonly LocalSetupItem[]): string {
  return byKind(items).map(({ title, one, many, items: found }) => title === 'Instructions' ? title : `${found.length} ${found.length === 1 ? one : many}`).join(', ')
}

const canImport = (item: LocalSetupItem) => item.importable && !item.imported

function itemNote(item: LocalSetupItem): string {
  if (!item.importable) return item.kind === 'mcp_local' ? 'Can’t be imported yet' : 'Not supported'
  return item.kind === 'instructions' ? 'Goes to Memories' : item.detail
}

/** Each tool is one closed row with one tick for all it has; opening it shows the items by kind. */
export function LocalSetupList({ scan, picked, busy, onToggle, className = '' }: {
  scan: LocalSetupScan
  picked: ReadonlySet<string>
  busy: boolean
  onToggle(ids: readonly string[], on: boolean): void
  className?: string
}) {
  const [open, setOpen] = useState<string | null>(null)
  return (
    <div className={cn('divide-y divide-(--soft-line) overflow-hidden rounded-[18px] bg-(--soft-group)', className)}>
      {scan.apps.map((app) => {
        const offered = app.items.filter(canImport).map((item) => item.id)
        const count = offered.filter((id) => picked.has(id)).length
        const state = count === 0 ? false : count === offered.length ? true : 'mixed'
        const expanded = open === app.id
        return <div key={app.id}>
          <div className="flex min-h-[58px] items-center">
            <Button variant="ghost" aria-expanded={expanded} title={app.location} onClick={() => setOpen(expanded ? null : app.id)}
              className="h-auto min-w-0 flex-1 justify-start gap-3 self-stretch rounded-none py-2.5 pr-1.5 pl-3.5 text-left font-normal text-foreground hover:bg-transparent">
              <span className="grid size-8 shrink-0 place-items-center rounded-[9px] bg-(--surface-subtle)"><AppLogo id={app.id} /></span>
              <span className="min-w-0 flex-1"><span className="block text-sm font-medium">{app.name}</span><span className="block truncate text-[12.5px] leading-[17px] text-(--muted)">{setupSummary(app.items)}</span></span>
              <span className="text-[12.5px] text-(--muted)">{!offered.length ? (app.items.some((item) => item.imported) ? 'Imported' : '') : state === 'mixed' ? `${count} of ${offered.length}` : ''}</span>
              <ChevronDown aria-hidden className={cn('size-3.5 text-(--muted) transition-transform motion-reduce:transition-none', expanded && 'rotate-180')} />
            </Button>
            {offered.length ? (
              // overlay:button-style: The tick for everything this tool has.
              <Button variant="ghost" role="checkbox" aria-checked={state} aria-label={`Import from ${app.name}`} disabled={busy} onClick={() => onToggle(offered, state !== true)}
                className="h-auto shrink-0 self-stretch rounded-none pr-4 pl-2 hover:bg-transparent"><Tick state={state} /></Button>
            ) : <span className="grid shrink-0 place-items-center pr-4 pl-2">{app.items.some((item) => item.imported) ? <CircleCheck size={17} className="text-emerald-500" aria-hidden /> : null}</span>}
          </div>
          {expanded ? <div className="pr-3.5 pb-2.5 pl-[58px] max-sm:pl-3.5">
            {byKind(app.items).map(({ title, items }) => <div key={title} role="group" aria-label={title}>
              <p className="pt-2 pb-0.5 text-[12.5px] text-(--muted)">{title}</p>
              {items.map((item) => (
                // overlay:button-style: The whole row is the checkbox.
                <Button key={item.id} variant="ghost" role="checkbox" aria-checked={picked.has(item.id) || Boolean(item.imported)} disabled={!canImport(item) || busy}
                  onClick={() => onToggle([item.id], !picked.has(item.id))}
                  className="h-auto w-full justify-start gap-[11px] rounded-none px-0 py-1.5 text-left text-[13px] leading-[18px] font-normal text-foreground hover:bg-transparent">
                  <Tick state={picked.has(item.id) || Boolean(item.imported)} />
                  <span className="min-w-0 flex-1"><span className="block truncate">{item.name}</span><span className="block truncate text-xs leading-4 text-(--muted)">{itemNote(item)}</span></span>
                  {item.imported ? <span className="text-xs text-(--muted)">Imported</span> : null}
                </Button>
              ))}
            </div>)}
          </div> : null}
        </div>
      })}
    </div>
  )
}
