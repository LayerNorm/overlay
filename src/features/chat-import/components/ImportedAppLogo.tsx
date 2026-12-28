import { ProviderLogo } from '@overlay/ui/ai'
import { cn } from '@overlay/ui'
import type { ImportedChatSource } from '@overlay/desktop-bridge/imported-chats'

const LOGOS: Partial<Record<ImportedChatSource, string>> = {
  chatgpt: '/assets/svg/landing/openai.svg', codex: '/assets/svg/landing/openai.svg',
  claude: '/assets/svg/landing/claude.svg', 'claude-code': '/assets/svg/landing/claude.svg',
}

/** The mark of the app a chat came from. The name is always beside it, so it is hidden from screen readers. */
export function ImportedAppLogo({ source, size = 18, className }: { source: ImportedChatSource; size?: number; className?: string }) {
  const src = LOGOS[source]
  if (!src) return <ProviderLogo provider="google" size={size} className={className} />
  // Monochrome marks follow the theme.
  // eslint-disable-next-line @next/next/no-img-element
  return <img src={src} alt="" width={size} height={size} className={cn('shrink-0', LOGOS.codex === src && 'dark:invert', className)} />
}
