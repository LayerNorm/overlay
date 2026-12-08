import { chatTabScopeFor } from '@/components/chrome/current-tab-store'

/** The scope the chat composer's tab chip uses; undefined while its messages cannot carry a tab. */
export function composerTabScope(chat: {
  activeChatId: string | null; composerMode: string; generationMode: string; generationChip: unknown
  isActiveLoading: boolean; isTemporaryChat: boolean
}): string | undefined {
  return chatTabScopeFor({
    chatId: chat.activeChatId,
    temporary: chat.isTemporaryChat,
    generating: Boolean(chat.generationChip) || chat.generationMode !== 'text',
    blocked: chat.isActiveLoading || chat.composerMode !== 'chat',
  })
}
