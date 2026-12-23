import { MessageFooter } from '@overlay/ui/ai'
import { FlashCopyIconButton } from '../FlashCopyIconButton'
import { messageActionVisibilityClass } from './message-action-visibility'

export function UserMessageActions({
  markdown,
  disabled = false,
  ariaLabel = 'Copy sent message as Markdown',
}: {
  markdown: string
  disabled?: boolean
  ariaLabel?: string
}) {
  if (!markdown.trim()) return null

  return (
    <MessageFooter className={`chat-exchange-actions--hover px-0 ${messageActionVisibilityClass()}`}>
      <FlashCopyIconButton
        copyText={markdown}
        disabled={disabled}
        ariaLabel={ariaLabel}
      />
    </MessageFooter>
  )
}
