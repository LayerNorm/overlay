import { useRef, useSyncExternalStore, type ReactNode, type SyntheticEvent } from 'react'
import {
  AtSign, Brain, Check, ChevronDown, Cloud, CloudOff, Folder, FolderPlus, Github, Info, Laptop, Paperclip, Plus, Settings,
  type LucideIcon,
} from 'lucide-react'
import { PromptInputButton, ContextMeter } from '@overlay/chat-react'
import { DelayedTooltip } from '@overlay/ui/overlays'
import { Button, DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@overlay/ui/primitives'

/** The proposed composer menus, and the row under the message box. The menus are built from `Menu` and `MenuRow`, so they look the same. */

/** Runs once the menu has closed and the message box has focus. */
let afterClose: (() => void) | null = null

function Menu({ trigger, width = 'w-56', align = 'start', onOpen, children }: {
  trigger: ReactNode
  align?: 'start' | 'end'
  width?: string
  onOpen?(): void
  children: ReactNode
}) {
  const chose = useRef(false)
  return (
    <DropdownMenu onOpenChange={(open) => { if (open) onOpen?.() }}>
      <DropdownMenuTrigger asChild>{trigger}</DropdownMenuTrigger>
      <DropdownMenuContent
        align={align}
        side="top"
        onClick={() => { chose.current = true }}
        onCloseAutoFocus={(event) => {
          // After a choice the person keeps typing; Escape goes back to the button.
          const composer = document.querySelector<HTMLElement>('[data-chat-composer] [contenteditable=true]')
          if (chose.current && composer) {
            event.preventDefault()
            composer.focus()
            afterClose?.()
          }
          afterClose = null
          chose.current = false
        }}
        className={`${width} rounded-xl border-0 bg-(--menu-fill) p-1 shadow-xl`}
      >
        {children}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

/** Reading the tip must not choose its row. */
const stop = (event: SyntheticEvent) => event.stopPropagation()

/** One line: icon and label, then a short note, switch, check or info tip on the right. */
function MenuRow({ Icon, label, info, infoAbove, note, title, selected, disabled, end, keepOpen, onSelect }: {
  Icon: LucideIcon
  label: string
  info?: string
  /** Opens the tip this far above the icon, clear of the menu: at the right edge there is no room beside it. */
  infoAbove?: number
  note?: string
  title?: string
  selected?: boolean
  disabled?: boolean
  end?: ReactNode
  keepOpen?: boolean
  onSelect(): void
}) {
  return (
    <DropdownMenuItem
      disabled={disabled}
      title={title}
      aria-description={info}
      onSelect={(event) => {
        if (keepOpen) event.preventDefault()
        onSelect()
      }}
      className="h-8 gap-2.5 rounded-lg px-2 py-0 text-[13px] text-(--foreground) data-highlighted:bg-(--foreground)/7"
    >
      <Icon size={15} strokeWidth={1.75} className="shrink-0 text-(--muted)" />
      <span className="min-w-0 flex-1 truncate">{label}</span>
      {note ? <span className="max-w-28 shrink-0 truncate text-xs text-(--muted-light)">{note}</span> : null}
      {end}
      {selected ? <Check size={14} strokeWidth={1.75} className="shrink-0" /> : null}
      {/* At the edge, so it never takes a click meant for the row. */}
      {info ? (
        <DelayedTooltip label={info} {...(infoAbove ? { side: 'top', sideOffset: infoAbove } : { side: 'right' })}>
          <span data-menu-info onPointerDown={stop} onPointerUp={stop} onClick={stop}
            className="inline-flex size-4 shrink-0 cursor-help items-center justify-center text-(--muted-light) hover:text-(--foreground)">
            <Info size={13} strokeWidth={1.75} aria-hidden />
          </span>
        </DelayedTooltip>
      ) : null}
    </DropdownMenuItem>
  )
}

function Chip({ Icon, label, name, disabled, last, ...props }: { Icon: LucideIcon; label: string; name: string; disabled?: boolean; last?: boolean }) {
  return (
    <Button {...props} variant="ghost" size="xs" aria-label={name} disabled={disabled}
      className={`h-6 max-w-[220px] gap-1.5 px-1.5 text-[11px] font-normal text-(--muted) data-[state=open]:bg-(--surface-subtle) data-[state=open]:text-(--foreground) ${last ? 'order-last' : ''}`}>
      <Icon size={12} strokeWidth={1.75} className="shrink-0" />
      <span className="truncate">{label}</span>
      <ChevronDown size={11} className="shrink-0 opacity-60" />
    </Button>
  )
}

function Switch({ on }: { on: boolean }) {
  return (
    <span aria-hidden className={`flex h-4 w-7 shrink-0 items-center rounded-full p-0.5 transition-colors ${on ? 'bg-(--foreground)/55' : 'bg-(--foreground)/15'}`}>
      <span className={`size-3 rounded-full bg-(--background) transition-transform ${on ? 'translate-x-3' : ''}`} />
    </span>
  )
}

export function PlusMenu({ files, memory, tools, onAttach, onMention, onToggleTool, onToggleMemory }: {
  files: boolean
  memory: boolean | null
  tools: Array<{ id: string; label: string; Icon: LucideIcon; selected: boolean }>
  onAttach(): void
  onMention(): void
  onToggleTool(id: string): void
  onToggleMemory(): void
}) {
  return (
    <Menu trigger={<PromptInputButton aria-label="Open attachment and tools menu" className="size-8!"><Plus size={18} strokeWidth={1.75} /></PromptInputButton>}>
      {files ? <MenuRow Icon={Paperclip} label="Attach files" onSelect={onAttach} /> : null}
      <MenuRow Icon={AtSign} label="Mention" onSelect={() => { afterClose = onMention }} />
      {tools.map((tool) => (
        <MenuRow key={tool.id} Icon={tool.Icon} label={tool.label} selected={tool.selected} onSelect={() => onToggleTool(tool.id)} />
      ))}
      {memory === null ? null : (
        <MenuRow Icon={Brain} label="Memory" end={<Switch on={memory} />} keepOpen onSelect={onToggleMemory} />
      )}
    </Menu>
  )
}

export function RunsOnMenu({ label, local, disabled, computerName, canRunHere, hasCloud, onThisComputer, onCloud, onSettings }: {
  label: string
  local: boolean
  disabled: boolean
  computerName: string | null
  canRunHere: boolean
  hasCloud: boolean
  onThisComputer(): void
  onCloud(): void
  onSettings(): void
}) {
  return (
    <Menu trigger={<Chip Icon={local ? Laptop : Cloud} label={label} name="Where this thread runs" disabled={disabled} />}>
      <MenuRow Icon={Laptop} label="This computer" selected={local} disabled={!canRunHere} onSelect={onThisComputer}
        info={canRunHere ? `Runs on ${computerName ?? 'this computer'}. You can only continue the thread here.` : 'Turn on Local computer in the agent’s settings.'} />
      <MenuRow Icon={Cloud} label="Cloud" selected={!local} onSelect={onCloud}
        info={hasCloud ? 'Runs in the cloud. You can continue the thread on any device.' : 'Turn on Cloud computer in the agent’s settings.'} />
      <MenuRow Icon={Settings} label="Computer settings" onSelect={onSettings} />
    </Menu>
  )
}

/** Where a folder is, in a word or two, and its full path for the tooltip. */
export function folderPlace(folder: { source: string; path?: string; repository?: string; name?: string }) {
  if (folder.source === 'mac') return { note: folder.path?.split('/').filter(Boolean).at(-2), path: folder.path }
  if (folder.source === 'github') return { note: folder.repository?.split('/')[0], path: folder.repository }
  return { note: 'Overlay Files', path: folder.name }
}

export function FolderMenu({ label, github = false, disabled, items, onOpen, onChoose, onGitHub }: {
  label: string
  github?: boolean
  disabled: boolean
  items: Array<{ key: string; title: string; note?: string; path?: string; github?: boolean; selected: boolean; onSelect(): void }>
  onOpen?(): void
  onChoose?(): void
  onGitHub?(): void
}) {
  return (
    <Menu width="w-72" onOpen={onOpen} trigger={<Chip Icon={github ? Github : Folder} label={label} name="Folder this thread works in" disabled={disabled} />}>
      <div className="max-h-64 overflow-y-auto">
        {items.map((item) => (
          <MenuRow key={item.key} Icon={item.github ? Github : Folder} label={item.title} note={item.note} title={item.path}
            selected={item.selected} onSelect={item.onSelect} />
        ))}
      </div>
      {onChoose ? <MenuRow Icon={FolderPlus} label="Choose folder…" onSelect={onChoose} /> : null}
      {onGitHub ? <MenuRow Icon={Github} label="Connect GitHub…" onSelect={onGitHub} /> : null}
    </Menu>
  )
}

const NOT_SYNCED = 'Saved only on this computer. With your own key, messages go straight to the model’s provider. '
  + 'Otherwise they pass through Overlay without being stored.'

export function SyncMenu({ synced, disabled, onChoose }: { synced: boolean; disabled?: boolean; onChoose(synced: boolean): void }) {
  return (
    <Menu align="end" trigger={<Chip last Icon={synced ? Cloud : CloudOff} label={synced ? 'Synced' : 'Not synced'} name="Cloud sync" disabled={disabled} />}>
      <MenuRow Icon={Cloud} label="Synced" selected={synced} onSelect={() => { if (!synced) onChoose(true) }}
        info="Saved to your workspace. You can read it on any device." infoAbove={18} />
      <MenuRow Icon={CloudOff} label="Not synced" selected={!synced} onSelect={() => { if (synced) onChoose(false) }} info={NOT_SYNCED} infoAbove={50} />
    </Menu>
  )
}

/**
 * Under the message box: where the thread runs (or the usual note) on the left, and what is about the next message on
 * the right, so the box itself only holds the message. Whether the thread is synced is always last on the right.
 */
export function ComposerBelow({ left, queueing, steerKey, contextUsage, controls }: {
  left: ReactNode
  /** A reply is running and something is typed. */
  queueing: boolean
  steerKey: string
  contextUsage?: { usedTokens: number; contextWindow: number } | null
  controls: ReactNode
}) {
  return (
    <div data-composer-below className="mt-1.5 flex min-h-6 min-w-0 items-center gap-0.5 px-1">
      {/* The thread's row joins this one, so sync can stay last, after anything else on the right. */}
      <div className="contents [&>div]:contents">{left}</div>
      <div className="order-1 ml-auto flex h-6 shrink-0 items-center gap-1.5 text-[11px] text-(--muted-light) empty:hidden">
        {queueing ? <span className="max-sm:hidden">↵ queue · {steerKey}↵ steer</span> : null}
        {contextUsage ? <ContextMeter {...contextUsage} /> : null}
        {controls}
      </div>
    </div>
  )
}

let requested: string[] = []
const listeners = new Set<() => void>()
const subscribe = (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener) } }
const current = () => requested

/** The tools chosen for the next message. Sample state: it does not change the sample replies. */
export function useRequestedTools() {
  const ids = useSyncExternalStore(subscribe, current, current)
  return {
    ids,
    toggle: (id: string) => {
      requested = requested.includes(id) ? requested.filter((entry) => entry !== id) : [...requested, id]
      listeners.forEach((listener) => listener())
    },
  }
}
