'use client'

import { createContext, useContext } from 'react'
import type { AttachmentPreview } from '@overlay/chat-react'

/**
 * What the open thread lets its earlier parts do (internal/develop/private-threads.md, "Moving a thread"). They ran
 * somewhere else, but the person is still in one thread: replying quotes them in its message box, and files open in it.
 */
export type ThreadPartActions = {
  onQuote?: (text: string) => void
  onOpenAttachmentPreview?: (preview: AttachmentPreview) => void
}

const Context = createContext<ThreadPartActions>({})
export const ThreadPartActionsProvider = Context.Provider
export const useThreadPartActions = () => useContext(Context)
