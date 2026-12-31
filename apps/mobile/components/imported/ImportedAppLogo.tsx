import React from 'react'
import type { ImportedChatSource } from '@overlay/desktop-bridge/imported-chats'
import { ProviderLogo } from '../identity/ProviderLogo'

const PROVIDERS: Record<ImportedChatSource, string> = { chatgpt: 'openai', codex: 'openai', claude: 'anthropic', 'claude-code': 'anthropic', gemini: 'google' }

/** The mark of the app a chat came from. Its name is always beside it. */
export function ImportedAppLogo({ source, size = 22 }: { source: ImportedChatSource; size?: number }) {
  return <ProviderLogo provider={PROVIDERS[source]} size={size} />
}
