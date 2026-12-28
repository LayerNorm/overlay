import { createContext, useContext } from 'react'
import type { GeneratedUiConnectorActions } from '../GeneratedUiCard'

/** Live connection state and logos for the apps named in chat; the app shell provides it once for every surface. */
export const MarkdownConnectorActionsContext = createContext<GeneratedUiConnectorActions | undefined>(undefined)

export function useMarkdownConnectorActions(): GeneratedUiConnectorActions | undefined {
  return useContext(MarkdownConnectorActionsContext)
}

/** When the reply around a card was finished, so the card knows when the links in it stop working. */
export const ReplyTimeContext = createContext<number | undefined>(undefined)

export function useReplyTime(): number | undefined {
  return useContext(ReplyTimeContext)
}
