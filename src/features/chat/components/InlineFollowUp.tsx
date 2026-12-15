'use client'

import { ChevronLeft, ChevronRight, X } from 'lucide-react'
import { Button } from '@overlay/ui/primitives'
import { useMemo, useState, type KeyboardEvent } from 'react'
import { replySuggestions } from './chat/reply-suggestions'
import type { ComposerViewProps } from './ChatComposerTypes'

function canSuggest(props: ComposerViewProps) {
  return props.mode === 'chat' && !props.showCenteredEmptyChat
    && !props.isActiveLoading && !props.isSendBlocked && !props.beforeComposerContent && !props.composerNotice
    && !props.input && !props.hasComposerText && !props.replyContext && !props.generationChip
    && !props.attachedImages.length && !props.pendingChatDocuments.length && !props.selectedToolIds.length
    && !props.queue?.running && !props.queue?.items.length
}

export function useInlineFollowUp(props: ComposerViewProps) {
  const [choice, setChoice] = useState<{ id: string; index: number } | null>(null)
  const reply = props.followUp
  const index = reply && choice?.id === reply.id ? choice.index : 0
  const answer = reply?.text
  const suggestions = useMemo(() => answer ? replySuggestions(answer) : [], [answer])
  const visible = reply && suggestions[index] && canSuggest(props)
  const dismiss = () => { if (reply) setChoice({ id: reply.id, index: -1 }) }
  const accept = () => {
    const editor = props.textareaRef.current
    const text = suggestions[index]
    if (!visible || !editor || !text || editor.getPlainText() || editor.getMentions().length) return
    editor.setPlainText(text)
    editor.focus()
  }

  function handleKey(event: KeyboardEvent) {
    if (!visible || event.shiftKey || event.altKey || event.metaKey || event.ctrlKey) return false
    if (event.key === 'Escape') dismiss()
    if (event.key !== 'Tab') return false
    event.preventDefault()
    accept()
    return true
  }

  const node = visible && reply && <InlineFollowUp suggestions={suggestions} index={index}
    onIndex={next => setChoice({ id: reply.id, index: next })} onAccept={accept} onDismiss={dismiss} />
  return { node, handleKey }
}

function InlineFollowUp({ suggestions, index, onIndex, onAccept, onDismiss }: {
  suggestions: string[]
  index: number
  onIndex(index: number): void
  onAccept(): void
  onDismiss(): void
}) {
  const count = suggestions.length
  return (
    <div role="group" aria-label="Suggested follow-up" className="flex items-start gap-1 px-3 pt-2 text-(--muted)">
      <Button variant="ghost" type="button" onClick={onAccept}
        className="h-auto min-w-0 flex-1 justify-start gap-2 rounded-md px-1 py-1 text-left text-sm leading-5 font-normal whitespace-normal hover:bg-transparent hover:text-(--foreground)">
        <span aria-live="polite">{suggestions[index]}</span>
        <kbd className="hidden shrink-0 rounded border border-(--border) px-1 text-[10px] leading-4 sm:inline">Tab</kbd>
      </Button>
      <div className="flex shrink-0 items-center gap-0.5 text-xs">
        <Button type="button" variant="ghost" size="icon-xs" aria-label="Previous suggestion" onClick={() => onIndex((index + count - 1) % count)}><ChevronLeft /></Button>
        <span className="tabular-nums">{index + 1}/{count}</span>
        <Button type="button" variant="ghost" size="icon-xs" aria-label="Next suggestion" onClick={() => onIndex((index + 1) % count)}><ChevronRight /></Button>
        <Button type="button" variant="ghost" size="icon-xs" aria-label="Dismiss suggestions" onClick={onDismiss}><X /></Button>
      </div>
    </div>
  )
}
