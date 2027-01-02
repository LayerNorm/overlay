'use client'

import type { ReactNode } from 'react'
import { Button } from '@overlay/ui/primitives'

export const WORKSPACE_BILLING_HREF = '/app/settings?section=workspace&workspace_tab=billing'

export type ComposerNoticeAction = { label: string } & ({ onSelect(): void } | { href: string })

function NoticeButton({ action, variant }: { action: ComposerNoticeAction; variant: 'primary' | 'ghost' }) {
  if ('href' in action) {
    return <Button asChild variant={variant} size="sm" className="rounded-full"><a href={action.href}>{action.label}</a></Button>
  }
  return <Button type="button" variant={variant} size="sm" className="rounded-full" onClick={action.onSelect}>{action.label}</Button>
}

/**
 * The one look for "you can't send here yet": the message box's shape with the reason and how to fix it. Chats,
 * automations, agent threads and failed replies all use it, so never draw another one.
 */
export function ComposerNotice({ children, action, secondary }: {
  children: ReactNode
  /** What most people should do next. */
  action?: ComposerNoticeAction | null
  secondary?: ComposerNoticeAction | null
}) {
  return (
    <div role="status" className="flex min-h-14 w-full flex-wrap items-center gap-x-3 gap-y-2 rounded-[22px] border border-(--border) bg-(--surface-elevated) py-2 pr-2.5 pl-5 text-sm text-(--muted)">
      <span className="min-w-0 flex-1 basis-48">{children}</span>
      {action || secondary ? (
        <span className="flex shrink-0 items-center gap-1">
          {secondary ? <NoticeButton action={secondary} variant="ghost" /> : null}
          {action ? <NoticeButton action={action} variant="primary" /> : null}
        </span>
      ) : null}
    </div>
  )
}

/** A reply the workspace's plan or balance stopped. */
export function UsageExhaustedNotice() {
  return (
    <ComposerNotice action={{ label: 'Open billing', href: WORKSPACE_BILLING_HREF }}>
      This workspace’s plan or balance couldn’t cover this reply.
    </ComposerNotice>
  )
}
