import type { ModelMessage } from 'ai'

export function latestUserMessageMatchesGoal(messages: readonly ModelMessage[], goal: string): boolean {
  const latest = messages.findLast(message => message.role === 'user')
  if (!latest) return false
  if (typeof latest.content === 'string') return latest.content === goal
  const [part] = latest.content
  return latest.content.length === 1 && part?.type === 'text' && part.text === goal
}
