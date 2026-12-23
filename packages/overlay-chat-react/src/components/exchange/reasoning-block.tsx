import { ASSISTANT_COLLAPSIBLE_BODY_CLASS } from '@overlay/chat-core'
import {
  Trace,
  TraceCollapsible,
  TraceCollapsibleContent,
  TraceCollapsibleTrigger,
  TraceLine,
} from '@overlay/ui/ai'
import { useEffect, useRef, useState } from 'react'
import { MarkdownMessage } from '../MarkdownMessage'

import { StepLabel, StepMark } from './step-line'

/**
 * Reasoning as a Trace step: open while the reasoning streams (rendered through
 * `MarkdownMessage`, like the reply), then collapsed to "Thought" with a chevron.
 */
export function ReasoningBlock({
  text,
  streaming,
}: {
  text: string
  streaming: boolean
}) {
  const [userExpanded, setUserExpanded] = useState(false)
  const scrollRef = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (streaming && scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight
    }
  }, [text, streaming])
  const hasContent = text.trim().length > 0
  const line = (
    <TraceLine status={streaming ? 'running' : undefined} className="step-line">
      <StepMark running={streaming} />
      <StepLabel id={streaming ? 'thinking' : 'thought'} running={streaming}>{streaming ? 'Thinking' : 'Thought'}</StepLabel>
    </TraceLine>
  )

  if (!hasContent) {
    return line
  }

  return (
    <Trace>
      <TraceCollapsible
        open={streaming || userExpanded}
        onOpenChange={(open) => {
          if (!streaming) setUserExpanded(open)
        }}
      >
        <TraceCollapsibleTrigger
          aria-label={streaming ? undefined : userExpanded ? 'Collapse reasoning' : 'Expand reasoning'}
        >
          {line}
        </TraceCollapsibleTrigger>
        <TraceCollapsibleContent>
          <div
            ref={scrollRef}
            className={`reasoning-markdown max-h-[min(42vh,304px)] overflow-y-auto text-[12px] leading-relaxed text-(--muted) ${ASSISTANT_COLLAPSIBLE_BODY_CLASS} ${streaming ? 'scrollbar-none' : 'scrollbar-thin'}`}
          >
            <MarkdownMessage text={text} isStreaming={streaming} suppressTypingIndicator />
          </div>
        </TraceCollapsibleContent>
      </TraceCollapsible>
    </Trace>
  )
}
