'use client'

import { Reply, X } from 'lucide-react'
import { Button } from '@overlay/ui/primitives'
import { messagePreviewText } from '@/shared/chat/message-preview'
import { ComposerRow, ComposerRowButton } from '../ComposerRow'
import type { ComposerViewProps } from '../ChatComposerTypes'

/** The message being replied to, on one line in the message box. Clicking it goes to that message. */
export function ReplyContextBar({ replyContext, setReplyContext, onOpenReplyTarget }: Pick<ComposerViewProps, 'replyContext' | 'setReplyContext' | 'onOpenReplyTarget'>) {
  if (!replyContext) return null
  const quote = (
    <>
      {replyContext.author ? <span className="mr-2 font-medium text-(--foreground)">{replyContext.author}</span> : null}
      {messagePreviewText(replyContext.snippet) || replyContext.snippet}
    </>
  )
  return (
    <div data-composer-reply className="px-1.5 pt-1.5">
      <ComposerRow
        icon={Reply}
        showActions
        actions={<ComposerRowButton label="Remove reply" onClick={() => setReplyContext(null)}><X size={15} strokeWidth={1.75} /></ComposerRowButton>}
      >
        {onOpenReplyTarget ? (
          <Button
            variant="ghost" type="button" title="Go to the message" onClick={() => onOpenReplyTarget(replyContext)}
            className="block h-8 w-full truncate rounded-none p-0 text-left text-[13px] font-normal text-inherit hover:bg-transparent hover:text-inherit"
          >
            {quote}
          </Button>
        ) : quote}
      </ComposerRow>
    </div>
  )
}
