import type { CapabilityCheck } from '@overlay/app-core'
import type { ChatToolRequestId } from '../../../src/shared/chat/tool-requests'

/** Tools a person can ask for in a message, with the same rules as the web's composer. */
export interface ChatToolOption {
  id: ChatToolRequestId
  label: string
  symbol: string
  isEnabled: (capabilities: CapabilityCheck) => boolean
}

const CHAT_TOOL_OPTIONS: readonly ChatToolOption[] = [
  { id: 'web_search', label: 'Search the web', symbol: 'globe', isEnabled: capabilities => capabilities.webSearch },
  { id: 'browser', label: 'Use its browser', symbol: 'cursorarrow', isEnabled: capabilities => capabilities.computers },
  { id: 'media', label: 'Make pictures and video', symbol: 'photo', isEnabled: () => true },
]

export function chatToolOptionsForCapabilities(capabilities: CapabilityCheck | null | undefined): ChatToolOption[] {
  return capabilities ? CHAT_TOOL_OPTIONS.filter(option => option.isEnabled(capabilities)) : []
}

export function isMemoryToggleAvailable(capabilities: CapabilityCheck | null | undefined): boolean {
  return Boolean(capabilities?.memory && capabilities.vectorSearch)
}
