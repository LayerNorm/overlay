'use client'

import { createContext, useContext } from 'react'

/** The parts of a room message that panels beside the transcript read. */
export type RoomTranscriptMessage = {
  id: string
  authorKind: string
  createdAt: number
  status?: 'generating' | 'completed' | 'error'
  parts?: unknown[]
  agentPlan?: ReadonlyArray<{ id: string; title: string; status: string }>
}

/** A thread's activity, which pages on its own so it doesn't depend on which messages are on screen. */
export type ThreadActivityHistory = {
  /** Oldest first. */
  messages: readonly RoomTranscriptMessage[]
  hasOlder: boolean
  loadingOlder: boolean
  loadOlder: () => void
}

export type RoomTranscript = {
  /** The loaded messages, including live replies. */
  messages: readonly RoomTranscriptMessage[]
  /** The synced room whose activity can be read, or null for a thread that supplies its own. */
  room: { workspaceId: string; conversationId: string } | null
  history?: ThreadActivityHistory
}

const RoomTranscriptContext = createContext<RoomTranscript>({ messages: [], room: null })

/** The open thread, for panels rendered beside its transcript (an agent thread's Progress or Changes). */
export const RoomTranscriptProvider = RoomTranscriptContext.Provider

export function useRoomTranscript(): RoomTranscript {
  return useContext(RoomTranscriptContext)
}
