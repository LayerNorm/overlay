import type { ReactNode } from 'react'

/** The start of a conversation: who or what it is with, in the same type as a new chat's greeting. */
export function ConversationEmptyHero({ avatar, title, description }: {
  avatar: ReactNode
  title: string
  description?: string
}) {
  return (
    <div className="flex min-w-0 flex-col items-center px-4 text-center">
      {avatar}
      <h2 className="mt-4 max-w-full text-balance break-words text-3xl text-(--foreground)" style={{ fontFamily: 'var(--font-serif)' }}>
        {title}
      </h2>
      {description ? <p className="mt-2 line-clamp-2 max-w-md text-balance break-words text-sm text-(--muted)">{description}</p> : null}
    </div>
  )
}
