import { SKIPPED_ANSWER, type AnsweredQuestion } from '@overlay/chat-core'
import { Bubble, BubbleContent } from '@overlay/ui/ai'
import { UserMessageBubble } from '../UserMessageBubble'

/** What the agent asked and what the person answered, as messages between them. */
export function AnsweredQuestions({ items }: { items: readonly AnsweredQuestion[] }) {
  return (
    <div data-slot="answered-questions" className="flex w-full flex-col gap-3 py-2.5 text-sm">
      {items.map(({ prompt, description, answer }, index) => (
        <div key={index} className="flex flex-col gap-2">
          <Bubble variant="muted" align="start">
            <BubbleContent className="select-text rounded-[18px] px-3.5 py-2.5 leading-normal whitespace-pre-wrap text-(--foreground)">
              {prompt}
              {description ? <span className="mt-0.5 block text-[13px] text-(--muted)">{description}</span> : null}
            </BubbleContent>
          </Bubble>
          <UserMessageBubble>
            {answer === SKIPPED_ANSWER ? <span className="text-(--muted)">Skipped</span> : answer}
          </UserMessageBubble>
        </div>
      ))}
    </div>
  )
}
