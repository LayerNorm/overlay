'use client'

import { createContext, useContext } from 'react'

/** The parts of a room message that panels beside the transcript read. */
export type RoomTranscriptMessage = {
  id: string
  authorKind: string
  createdAt: number
  status?: 'generating' | 'completed' | 'error'
  parts?: unknown[]
  /** Waits for the person, when no part of the message says so. */
  waiting?: boolean
  agentPlan?: ReadonlyArray<{ id: string; title: string; status: string }>
}

export type RoomTranscript = {
  /** The loaded messages, including live replies. */
  messages: readonly RoomTranscriptMessage[]
  /** Where the thread's whole activity is read, as it pages separately from the messages: a synced room, … */
  room: { workspaceId: string; conversationId: string } | null
  /** … or a private thread, whose activity is on this computer. */
  privateThread?: { workspaceId: string; threadId: string }
}

const RoomTranscriptContext = createContext<RoomTranscript>({ messages: [], room: null })

/** The open thread, for panels rendered beside its transcript (an agent thread's Progress or Changes). */
export const RoomTranscriptProvider = RoomTranscriptContext.Provider

export function useRoomTranscript(): RoomTranscript {
  return useContext(RoomTranscriptContext)
}
