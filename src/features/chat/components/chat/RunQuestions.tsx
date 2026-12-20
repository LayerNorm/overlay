'use client'

import { QuestionnairePanel, type QuestionnairePanelItem } from '@overlay/ui/primitives'
import { formatRunAnswers, type RunQuestion } from '@layernorm/overlay-agent-bridge-protocol/run-questions'

function questionItem(question: RunQuestion, index: number): QuestionnairePanelItem {
  const choices = question.choices?.map(({ label, description }) => ({ value: label, label, description }))
  const writesOwn = question.allowCustomAnswer || !choices?.length
  return {
    name: `question-${index}`,
    prompt: question.prompt,
    description: question.description,
    required: !question.optional,
    multiple: question.multiple,
    choices,
    ...(writesOwn ? { input: { label: choices?.length ? 'Or write your own answer' : 'Your answer' } } : {}),
  }
}

/** An agent's questions, in synced and private threads. The answers come back as one text. */
export function RunQuestions({ questions, disabled, submitLabel, onAnswer }: {
  questions: readonly RunQuestion[]
  disabled?: boolean
  submitLabel?: string
  onAnswer(text: string): void
}) {
  const items = questions.map(questionItem)
  return (
    <div className="mb-2">
      <QuestionnairePanel
        items={items}
        disabled={disabled}
        submitLabel={submitLabel}
        onAnswers={(answers) => onAnswer(formatRunAnswers(questions, items.map(item => answers[item.name])).trim())}
      />
    </div>
  )
}
