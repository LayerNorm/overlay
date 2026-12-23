import { createContext, useContext, type ReactNode } from 'react'
import type { DraftModalState } from '@overlay/chat-core'

export type DraftCardProps = {
  /** The tool call that made the draft: the same after a reload. */
  toolKey: string
  state: DraftModalState
  /** Everything the tool returned. A newer automation draft adds its local `schedule` and `timezone`. */
  output: Record<string, unknown>
}

const DraftCardContext = createContext<((props: DraftCardProps) => ReactNode) | null>(null)

/** Draws the app's own card for a drafted automation or skill, on every surface that shows replies. */
export const DraftCardProvider = DraftCardContext.Provider

export const useDraftCardRenderer = () => useContext(DraftCardContext)
