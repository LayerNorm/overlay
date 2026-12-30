import {
  Archive, ArchiveRestore, Bell, BellOff, Cloud, Link2, LogOut, Mail, MailOpen, Pencil, Pin, PinOff, Search, Share2, Trash2, Undo2, UsersRound,
} from 'lucide-react'
import type { MenuGroups } from '@overlay/ui/primitives'

/** What a person can do with a thread, chat or channel. What is missing isn't offered. */
export interface ConversationMenuActions {
  /** These four are about the open conversation, so only its ⋯ button has them. */
  onFind?: () => void
  onPeople?: () => void
  onPinnedMessages?: () => void
  onUndoFiles?: { run(): void; disabled: boolean }
  onRename?: () => void
  pinned?: boolean
  onPin?: (pinned: boolean) => void
  unread?: boolean
  onUnread?: (unread: boolean) => void
  muted?: boolean
  onMute?: (muted: boolean) => void
  onCopyLink?: () => void
  onShare?: () => void
  onMoveToCloud?: () => void
  leaveLabel?: 'Leave channel' | 'Leave thread'
  onLeave?: () => void
  archived?: boolean
  onArchive?: () => void
  /** A thread on this computer, which has no archive in the cloud to come back from. */
  onDelete?: () => void
}

/**
 * The one list of actions for threads, chats and channels. The right-click menu in the sidebar and the ⋯ button in the
 * header both show it, so an action added here is in both.
 */
export function conversationMenu(actions: ConversationMenuActions): MenuGroups {
  const { onFind, onPeople, onPinnedMessages, onUndoFiles, onRename, onPin, onUnread, onMute, onCopyLink, onShare, onMoveToCloud, onLeave, onArchive, onDelete } = actions
  return [
    [
      onFind && { id: 'find', label: 'Find in thread', icon: Search, hint: '⌘F', onSelect: onFind },
      onPeople && { id: 'people', label: 'People', icon: UsersRound, onSelect: onPeople },
      onPinnedMessages && { id: 'pinned-messages', label: 'Pinned messages', icon: Pin, onSelect: onPinnedMessages },
      onUndoFiles && { id: 'undo-files', label: 'Undo last file changes', icon: Undo2, disabled: onUndoFiles.disabled, onSelect: onUndoFiles.run },
    ],
    [
      onRename && { id: 'rename', label: 'Rename', icon: Pencil, onSelect: onRename },
      onPin && { id: 'pin', label: actions.pinned ? 'Unpin' : 'Pin', icon: actions.pinned ? PinOff : Pin, onSelect: () => onPin(!actions.pinned) },
      onUnread && { id: 'unread', label: actions.unread ? 'Mark as read' : 'Mark as unread', icon: actions.unread ? MailOpen : Mail, onSelect: () => onUnread(!actions.unread) },
      onMute && { id: 'mute', label: actions.muted ? 'Unmute' : 'Mute', icon: actions.muted ? Bell : BellOff, onSelect: () => onMute(!actions.muted) },
    ],
    [
      onCopyLink && { id: 'link', label: 'Copy link', icon: Link2, immediate: true, onSelect: onCopyLink },
      onShare && { id: 'share', label: 'Share…', icon: Share2, onSelect: onShare },
      onMoveToCloud && { id: 'cloud', label: 'Move to cloud…', icon: Cloud, onSelect: onMoveToCloud },
    ],
    [
      onLeave && { id: 'leave', label: actions.leaveLabel ?? 'Leave channel', icon: LogOut, onSelect: onLeave },
      onArchive && { id: 'archive', label: actions.archived ? 'Restore' : 'Archive', icon: actions.archived ? ArchiveRestore : Archive, onSelect: onArchive },
      onDelete && { id: 'delete', label: 'Delete from this computer…', icon: Trash2, destructive: true, onSelect: onDelete },
    ],
  ]
}
