'use client'

import { createContext, useContext } from 'react'
import type { ActivityMessage } from '@/shared/agents/thread-steps'

/** The parts of a room message that panels beside the transcript read. */
export type RoomTranscriptMessage = ActivityMessage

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
