'use client'

import { isWindowsPath } from '@/shared/agents/local-paths'
import { createContext, use, useRef, type ReactNode, type RefObject, type SyntheticEvent } from 'react'
import {
  AtSign, Brain, Check, ChevronDown, Cloud, Folder, FolderPlus, Github, Info, Laptop, Paperclip, Plus, Settings,
  type LucideIcon,
} from 'lucide-react'
import { PromptInputButton } from '@overlay/chat-react'
import { Button, DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@overlay/ui/primitives'
import type { ChatToolRequestId } from '@/shared/chat/tool-requests'
import { DelayedTooltip } from './DelayedTooltip'

/**
 * The menus in and under the message box (internal/develop/interface-design.md). All of them are built from
 * `ComposerMenu` and `ComposerMenuRow`, so they look and behave the same.
 */

/** What to do once the menu has closed and the message box has focus. */
const AfterClose = createContext<RefObject<(() => void) | null> | null>(null)

export function ComposerMenu({ trigger, width = 'w-56', align = 'start', onOpen, children }: {
  trigger: ReactNode
  align?: 'start' | 'end'
  width?: string
  onOpen?(): void
  children: ReactNode
}) {
  const chose = useRef(false)
  const triggerRef = useRef<HTMLButtonElement>(null)
  const afterClose = useRef<(() => void) | null>(null)
  return (
    <DropdownMenu onOpenChange={(open) => { if (open) onOpen?.() }}>
      <DropdownMenuTrigger ref={triggerRef} asChild>{trigger}</DropdownMenuTrigger>
      <DropdownMenuContent
        align={align}
        side="top"
        onClick={() => { chose.current = true }}
        onCloseAutoFocus={(event) => {
          // After a choice the person keeps typing; Escape goes back to the button.
          const composer = triggerRef.current?.closest('[data-chat-composer]')?.querySelector<HTMLElement>('[contenteditable=true]')
          if (chose.current && composer) {
            event.preventDefault()
            composer.focus()
            afterClose.current?.()
          }
          afterClose.current = null
          chose.current = false
        }}
        className={`${width} rounded-xl border-0 bg-(--menu-fill) p-1 shadow-xl`}
      >
        <AfterClose value={afterClose}>{children}</AfterClose>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

/** Reading the tip must not choose its row. */
const stop = (event: SyntheticEvent) => event.stopPropagation()

/** One line: icon and label, then a short note, switch, check or info tip on the right. */
export function ComposerMenuRow({ Icon, label, info, tipAboveRow, note, title, selected, toggle, disabled, end, keepOpen, expanded, afterClose, onSelect }: {
  Icon: LucideIcon
  label: string
  info?: string
  /** This row's place in a menu with no room beside it, so its tip opens above the whole menu and covers no row. */
  tipAboveRow?: number
  note?: string
  title?: string
  /** Set, even to false, on a row that is one of the choices. */
  selected?: boolean
  /** Turns on and off by itself, instead of being one choice out of several. */
  toggle?: boolean
  disabled?: boolean
  end?: ReactNode
  keepOpen?: boolean
  /** For a row that shows more rows below it. */
  expanded?: boolean
  /** Runs after the menu closes and the message box has focus again. */
  afterClose?(): void
  onSelect?(): void
}) {
  const afterCloseRef = use(AfterClose)
  return (
    <DropdownMenuItem
      {...(selected === undefined ? {} : { role: toggle ? 'menuitemcheckbox' : 'menuitemradio', 'aria-checked': selected })}
      disabled={disabled}
      title={title}
      aria-description={info}
      aria-expanded={expanded}
      onSelect={(event) => {
        if (keepOpen) event.preventDefault()
        if (afterCloseRef && afterClose) afterCloseRef.current = afterClose
        onSelect?.()
      }}
      className="h-8 gap-2.5 rounded-lg px-2 py-0 text-[13px] text-(--foreground) data-highlighted:bg-(--foreground)/7"
    >
      <Icon size={15} strokeWidth={1.75} className="shrink-0 text-(--muted)" />
      <span className="min-w-0 flex-1 truncate">{label}</span>
      {note ? <span className="max-w-28 shrink-0 truncate text-xs text-(--muted-light)">{note}</span> : null}
      {end}
      {expanded === undefined ? null : <ChevronDown size={14} strokeWidth={1.75} aria-hidden className={`shrink-0 text-(--muted-light) ${expanded ? '' : '-rotate-90'}`} />}
      {selected && !end ? <Check size={14} strokeWidth={1.75} className="shrink-0" /> : null}
      {/* At the edge, so it never takes a click meant for the row. */}
      {info ? (
        <DelayedTooltip label={info} contentClassName="text-left text-wrap font-normal" side={tipAboveRow === undefined ? 'right' : 'top'}
          sideOffset={tipAboveRow === undefined ? undefined : 18 + tipAboveRow * 32}>
          <span data-menu-info onPointerDown={stop} onPointerUp={stop} onClick={stop}
            className="inline-flex size-4 shrink-0 cursor-help items-center justify-center text-(--muted-light) hover:text-(--foreground)">
            <Info size={13} strokeWidth={1.75} aria-hidden />
          </span>
        </DelayedTooltip>
      ) : null}
    </DropdownMenuItem>
  )
}

export function ComposerMenuChip({ Icon, label, name, disabled, last, ...props }: { Icon: LucideIcon; label: string; name: string; disabled?: boolean; last?: boolean }) {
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

export function PlusMenu({ files, memory, tools, extra, onAttach, onMention, onToggleTool, onToggleMemory }: {
  files: boolean
  memory: boolean | null
  tools: ReadonlyArray<{ id: ChatToolRequestId; label: string; Icon: LucideIcon; selected: boolean }>
  /** Rows after Attach files: the page beside the Chrome panel, or a web thread's folder. */
  extra?: ReactNode
  onAttach(): void
  onMention(): void
  onToggleTool(id: ChatToolRequestId): void
  onToggleMemory(): void
}) {
  return (
    <ComposerMenu width="w-max min-w-56 max-w-72" trigger={<PromptInputButton aria-label="Open attachment and tools menu" className="size-8!"><Plus size={18} strokeWidth={1.75} /></PromptInputButton>}>
      {files ? <ComposerMenuRow Icon={Paperclip} label="Attach files" onSelect={onAttach} /> : null}
      {extra}
      <ComposerMenuRow Icon={AtSign} label="Mention" afterClose={onMention} />
      {tools.map((tool) => (
        <ComposerMenuRow key={tool.id} Icon={tool.Icon} label={tool.label} selected={tool.selected} toggle onSelect={() => onToggleTool(tool.id)} />
      ))}
      {memory === null ? null : (
        <ComposerMenuRow Icon={Brain} label="Memory" end={<Switch on={memory} />} selected={memory} toggle keepOpen onSelect={onToggleMemory} />
      )}
    </ComposerMenu>
  )
}

const LOCAL_OFF = 'Turn on Local computer in the agent’s settings.'

export function RunsOnMenu({ label, local, disabled, thisComputer, computers = [], computersAllowed = true, hasCloud, cloudNeedsPlan = false, onOpen, onCloud, onSettings }: {
  label: string
  local: boolean
  disabled: boolean
  /** The computer the desktop app is open on. */
  thisComputer?: { name: string | null; selected: boolean; canRun: boolean; onSelect(): void }
  /** The person's other connected computers. */
  computers?: ReadonlyArray<{ id: string; name: string; online: boolean; off?: boolean; selected: boolean; onSelect(): void }>
  /** The agent may use the person's computers. */
  computersAllowed?: boolean
  hasCloud: boolean
  /** Free: choosing Cloud opens the plans instead. */
  cloudNeedsPlan?: boolean
  onOpen?(): void
  onCloud(): void
  onSettings(): void
}) {
  return (
    <ComposerMenu width="w-64" onOpen={onOpen} trigger={<ComposerMenuChip Icon={local ? Laptop : Cloud} label={label} name="Where this thread runs" disabled={disabled} />}>
      {thisComputer ? (
        <ComposerMenuRow Icon={Laptop} label="This computer" note={cloudNeedsPlan ? 'Free' : undefined} selected={thisComputer.selected} disabled={!thisComputer.canRun} onSelect={thisComputer.onSelect}
          info={thisComputer.canRun ? `Continues on ${thisComputer.name ?? 'this computer'}. With Sync on, you can read it on any device.` : LOCAL_OFF} />
      ) : null}
      {computers.map((computer) => (
        <ComposerMenuRow key={computer.id} Icon={Laptop} label={computer.name} note={computer.off ? 'Off' : computer.online ? undefined : 'Offline'} selected={computer.selected}
          disabled={!computersAllowed || ((!computer.online || computer.off) && !computer.selected)} onSelect={computer.onSelect}
          info={!computersAllowed ? LOCAL_OFF : computer.off ? 'Turn it on in Settings → Computers to use it.' : computer.online ? 'The agent works on this computer. You can continue the thread on any device.' : 'Open Overlay on this computer to use it.'} />
      ))}
      <ComposerMenuRow Icon={Cloud} label="Cloud" note={cloudNeedsPlan ? 'Needs a paid plan' : undefined} selected={!local && !thisComputer?.selected} onSelect={onCloud}
        info={cloudNeedsPlan ? 'Cloud threads need a paid plan. Choose one to run threads in the cloud.'
          : hasCloud ? 'Continues in the cloud, on any device.' : 'Turn on Cloud computer in the agent’s settings.'} />
      <ComposerMenuRow Icon={Settings} label="Computers" onSelect={onSettings} />
    </ComposerMenu>
  )
}

/** Where a folder is, in a word or two, and its full path for the tooltip. */
export function folderPlace(folder: { source: string; path?: string; repository?: string; name?: string }) {
  if (folder.source === 'mac') return { note: folder.path?.split(isWindowsPath(folder.path) ? /[\\/]/ : '/').filter(Boolean).at(-2), path: folder.path }
  if (folder.source === 'github') return { note: folder.repository?.split('/')[0], path: folder.repository }
  return { note: 'Overlay Files', path: folder.name }
}

/** A folder in Overlay Files, as the folder menu of any thread lists it. */
export function filesFolderRow(option: { fileId: string; path: string; scope: string }) {
  return {
    key: `overlay:${option.fileId}`, title: option.path, note: 'Overlay Files',
    path: `${option.path} · ${option.scope === 'workspace' ? 'Workspace files' : 'Personal files'}`,
  }
}

type FolderRowsProps = {
  items: ReadonlyArray<{ key: string; title: string; note?: string; path?: string; github?: boolean; selected: boolean; onSelect(): void }>
  onChoose?(): void
  onGitHub?(): void
  gitHubLabel?: string
  /** Said below the folders while more are on their way. */
  loading?: string
}

/** Folders scroll; choosing another one or connecting GitHub stays in view below them. */
export function FolderRows({ items, onChoose, onGitHub, gitHubLabel = 'Connect GitHub…', loading }: FolderRowsProps) {
  return (
    <>
      <div className="max-h-64 overflow-y-auto">
        {items.map((item) => (
          <ComposerMenuRow key={item.key} Icon={item.github ? Github : Folder} label={item.title} note={item.note} title={item.path}
            selected={item.selected} onSelect={item.onSelect} />
        ))}
      </div>
      {onChoose ? <ComposerMenuRow Icon={FolderPlus} label="Choose folder…" onSelect={onChoose} /> : null}
      {loading ? <p role="status" className="px-2 py-1.5 text-xs text-(--muted-light)">{loading}</p> : null}
      {onGitHub && !loading ? <ComposerMenuRow Icon={Github} label={gitHubLabel} onSelect={onGitHub} /> : null}
    </>
  )
}

export function FolderMenu({ label, github = false, disabled, onOpen, ...rows }: FolderRowsProps & {
  label: string
  github?: boolean
  disabled: boolean
  onOpen?(): void
}) {
  return (
    <ComposerMenu width="w-72" onOpen={onOpen} trigger={<ComposerMenuChip Icon={github ? Github : Folder} label={label} name="Folder this thread works in" disabled={disabled} />}>
      <FolderRows {...rows} />
    </ComposerMenu>
  )
}
