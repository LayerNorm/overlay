/**
 * Where a message sits in its thread. Two messages can share a `createdAt`, so the database's own insertion time
 * breaks the tie, in the same order the index uses.
 */
export type MessagePosition = { createdAt: number; insertedAt: number }

/** One end of a page. `inclusive` says whether the message at this position is on the page. */
export type PageEdge = MessagePosition & { inclusive: boolean }

export type MessagePageRange = {
  /** `older` reads back from the `newest` edge; `newer` reads forward from the `oldest` edge. */
  direction: 'older' | 'newer'
  /** The page's newest edge, or nothing for the live end of the thread. */
  newest?: PageEdge
  /** The page's oldest edge, or nothing for the start of the thread. */
  oldest?: PageEdge
  limit: number
}

/** Messages newest first, each with its position, whichever way the page was read. */
export type MessagePage<Message> = {
  messages: Message[]
  positions: MessagePosition[]
  /** Everything between the page's edges was returned. */
  complete: boolean
}

export function comparePositions(left: MessagePosition, right: MessagePosition): number {
  return left.createdAt - right.createdAt || left.insertedAt - right.insertedAt
}

export function samePosition(left: MessagePosition | null | undefined, right: MessagePosition | null | undefined): boolean {
  return Boolean(left && right && comparePositions(left, right) === 0)
}
