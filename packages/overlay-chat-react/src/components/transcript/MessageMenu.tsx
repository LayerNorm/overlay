'use client'

import { createContext, useContext, useRef, type ReactElement } from 'react'
import { Copy, GitBranch, Link2, Pencil, Pin, PinOff, Reply, RotateCw, Search, Square, Trash2 } from 'lucide-react'
import { usePlatformActions } from '@overlay/ui/platform-actions'
import { ItemContextMenu, type MenuGroups } from '@overlay/ui/primitives'

/** What a person can do with one message. What is missing isn't offered. */
export interface MessageMenuActions {
  /** What Copy copies. */
  text: string
  /** Replies to the message, or to the words selected in it. */
  onReply?: (words?: string) => void
  onRetry?: () => void
  onBranch?: () => void
  onCopyLink?: () => void
  pinned?: boolean
  onTogglePinned?: () => void
  onEdit?: () => void
  onDelete?: () => void
  deleteLabel?: string
  /** The turn is still running, so it can't be deleted or branched. */
  locked?: boolean
  /** Only while the reply is being written. */
  onStop?: () => void
}

const MessageSearchContext = createContext<((words: string) => void) | null>(null)
/** Says how to look up selected words everywhere; without it that isn't offered. */
export const MessageSearchProvider = MessageSearchContext.Provider

const SEARCH_LABEL_CHARS = 24

export function selectionMenu(words: string, actions: Pick<MessageMenuActions, 'onReply'>, copy: (text: string) => void, search: ((words: string) => void) | null): MenuGroups {
  const line = words.replace(/\s+/g, ' ')
  const label = line.length > SEARCH_LABEL_CHARS ? `${line.slice(0, SEARCH_LABEL_CHARS).trimEnd()}…` : line
  return [[
    { id: 'copy', label: 'Copy', icon: Copy, immediate: true, onSelect: () => copy(words) },
    actions.onReply && { id: 'reply', label: 'Reply to this', icon: Reply, onSelect: () => actions.onReply!(words) },
    search && { id: 'search', label: `Search for “${label}”`, icon: Search, onSelect: () => search(line) },
  ]]
}

export function messageMenu(actions: MessageMenuActions, copy: (text: string) => void): MenuGroups {
  const { text, locked, pinned } = actions
  if (actions.onStop) {
    return [[
      { id: 'stop', label: 'Stop', icon: Square, onSelect: actions.onStop },
      text !== '' && { id: 'copy', label: 'Copy', icon: Copy, immediate: true, onSelect: () => copy(text) },
    ]]
  }
  return [
    [
      actions.onReply && { id: 'reply', label: 'Reply', icon: Reply, onSelect: () => actions.onReply!() },
      { id: 'copy', label: 'Copy', icon: Copy, immediate: true, disabled: text === '', onSelect: () => copy(text) },
      actions.onCopyLink && { id: 'link', label: 'Copy link', icon: Link2, immediate: true, onSelect: actions.onCopyLink },
    ],
    [
      actions.onRetry && { id: 'retry', label: 'Try again', icon: RotateCw, onSelect: actions.onRetry },
      actions.onBranch && { id: 'branch', label: 'Branch from here', icon: GitBranch, disabled: locked, onSelect: actions.onBranch },
      actions.onTogglePinned && { id: 'pin', label: pinned ? 'Unpin' : 'Pin', icon: pinned ? PinOff : Pin, onSelect: actions.onTogglePinned },
      actions.onEdit && { id: 'edit', label: 'Edit', icon: Pencil, onSelect: actions.onEdit },
    ],
    [
      actions.onDelete && { id: 'delete', label: actions.deleteLabel ?? 'Delete', icon: Trash2, destructive: true, disabled: locked, onSelect: actions.onDelete },
    ],
  ]
}

/** The words selected inside an element, or ''. */
function selectedWords(element: Element): string {
  const selection = window.getSelection()
  if (!selection || selection.isCollapsed || !selection.rangeCount || !selection.containsNode(element, true)) return ''
  return selection.toString().trim()
}

/**
 * The right-click menu of a message: about the words selected in it when there are some, otherwise about the message.
 * A link or picture in it keeps the browser's own menu, and so does long press, which selects text on a phone.
 */
export function MessageContextMenu({ actions, children }: { actions: MessageMenuActions; children: ReactElement }) {
  const { copyText } = usePlatformActions()
  const search = useContext(MessageSearchContext)
  const words = useRef('')
  const copy = (text: string) => { void copyText(text) }
  return (
    <ItemContextMenu
      label="Message" mouseOnly systemMenuOn="a[href], img, video, audio"
      // Read before the right-click itself, which selects the word under the pointer on a Mac.
      onPress={(element) => { words.current = selectedWords(element) }}
      groups={() => words.current ? selectionMenu(words.current, actions, copy, search) : messageMenu(actions, copy)}
    >
      {children}
    </ItemContextMenu>
  )
}
