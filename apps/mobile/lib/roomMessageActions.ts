import type { SheetAction } from '../components/chat/MessageSheet'

export type RoomAction = 'reply' | 'thread' | 'copy' | 'share' | 'pin' | 'save' | 'unread' | 'edit' | 'delete' | 'report' | 'retry'

/** The rows under a held message in a direct message, channel or reply thread. Only its author can change it. */
export function roomMessageActions({ mine, failed = false, inThread, pinned, saved, hasText, run }: {
  mine: boolean
  /** Could not be sent, so there is nothing else to do with it yet. */
  failed?: boolean
  inThread: boolean
  pinned: boolean
  saved: boolean
  hasText: boolean
  run: (action: RoomAction) => void
}): SheetAction[][] {
  const row = (action: RoomAction, label: string, icon: string, destructive = false): SheetAction =>
    ({ label, icon, ...(destructive ? { destructive } : {}), onPress: () => run(action) })
  if (failed) return [[row('retry', 'Try again', 'arrow.clockwise'), ...(hasText ? [row('copy', 'Copy', 'doc.on.doc')] : [])]]
  return [
    [
      row('reply', 'Reply', 'arrowshape.turn.up.left'),
      ...(inThread ? [] : [row('thread', 'Start a thread', 'bubble.left.and.bubble.right')]),
      ...(hasText ? [row('copy', 'Copy', 'doc.on.doc'), row('share', 'Share', 'square.and.arrow.up')] : []),
    ],
    [
      row('pin', pinned ? 'Unpin' : 'Pin', pinned ? 'pin.slash' : 'pin'),
      row('save', saved ? 'Remove from saved' : 'Save', saved ? 'bookmark.slash' : 'bookmark'),
      ...(inThread ? [] : [row('unread', 'Mark as unread', 'envelope.badge')]),
    ],
    mine
      ? [...(hasText ? [row('edit', 'Edit', 'pencil')] : []), row('delete', 'Delete', 'trash', true)]
      : [row('report', 'Report', 'flag')],
  ]
}
