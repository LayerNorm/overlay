'use client'

import { X } from 'lucide-react'
import { Button } from '@overlay/ui/primitives'
import { useId, useState, type KeyboardEvent } from 'react'
import type { ComposerViewProps } from './ChatComposerTypes'

function canSuggest(props: ComposerViewProps) {
  return props.mode === 'chat' && !props.showCenteredEmptyChat
    && !props.isActiveLoading && !props.isSendBlocked && !props.beforeComposerContent && !props.composerNotice
    && !props.input && !props.hasComposerText && !props.replyContext && !props.generationChip
    && !props.attachedImages.length && !props.pendingChatDocuments.length && !props.selectedToolIds.length
    && !props.queue?.running && !props.queue?.items.length
}

export function useInlineFollowUp(props: ComposerViewProps) {
  const [dismissed, setDismissed] = useState<string>()
  const descriptionId = useId()
  const reply = props.followUp
  const text = reply?.id !== dismissed && canSuggest(props) ? reply?.suggestions[0] : undefined

  function dismiss() {
    setDismissed(reply?.id)
    props.textareaRef.current?.focus()
  }

  function accept() {
    const editor = props.textareaRef.current
    if (!text || !editor || editor.getPlainText() || editor.getMentions().length) return false
    editor.setPlainText(text)
    dismiss()
    return true
  }

  function handleKey(event: KeyboardEvent) {
    if (!text || event.defaultPrevented || event.nativeEvent.isComposing || event.repeat
      || event.shiftKey || event.altKey || event.metaKey || event.ctrlKey) return false
    if (event.key === 'Escape') {
      dismiss()
      event.preventDefault()
      return true
    }
    if ((event.key === 'Tab' || event.key === ' ') && accept()) {
      event.preventDefault()
      return true
    }
    return false
  }

  const prediction = text ? {
    descriptionId,
    accept,
    node: (
      <div role="group" aria-label="Suggested follow-up" className="relative z-10 col-start-1 row-start-1 flex min-w-0 items-start pointer-events-none text-(--muted)">
        <span id={descriptionId} className="sr-only" aria-live="polite">Suggested draft. {text} Press Space or Tab to accept, Escape to dismiss.</span>
        <Button type="button" variant="ghost" tabIndex={-1} onClick={accept} aria-label={`Use suggestion: ${text}`}
          className="block h-auto min-w-0 flex-1 rounded-none px-0.5 py-1 text-start text-sm leading-6 font-normal whitespace-pre-wrap text-(--muted) hover:bg-transparent hover:text-(--muted) wrap-break-word">
          <span className="pointer-events-auto cursor-pointer">{text}</span>
        </Button>
      </div>
    ),
  } : undefined

  const dismissButton = text && (
    <Button type="button" variant="ghost" size="icon-sm" className="shrink-0 rounded-full text-(--muted)"
      aria-label="Dismiss suggestions" onClick={dismiss}><X /></Button>
  )
  return { prediction, handleKey, dismissButton }
}
