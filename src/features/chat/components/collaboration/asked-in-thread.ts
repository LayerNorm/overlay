import type { RoomMessageRecord } from './room-message-view'

/** One agent asked by a question in this thread, and whether its answer is here yet. */
export type AskedAgent = { name: string; state: 'waiting' | 'replied' | 'failed' | 'asked' }

type AskRow = Pick<RoomMessageRecord, 'id' | 'turnId' | 'authorKind' | 'authorPrincipalId' | 'content' | 'parts' | 'status' | 'conversationId'>

/** The turn that asked this question, when another agent's turn in the same thread asked it. */
function askingTurn(message: AskRow): string | undefined {
  if (message.authorKind !== 'agent') return undefined
  const turn = message.parts?.find((part) => part.type === 'data-agent-lineage')?.data?.askedInTurnId
  return typeof turn === 'string' ? turn : undefined
}

/**
 * An agent's reply row exists before the questions it asks, so by time its final answer would sit above them. This puts
 * that reply after its questions and their answers, the order in which they were said.
 */
export function placeRepliesAfterQuestions<Row extends AskRow>(messages: Row[]): Row[] {
  const byTurn = new Map(messages.filter((message) => message.authorKind === 'agent').map((message) => [message.turnId, message]))
  const waitsFor = new Map<Row, Set<Row>>()
  for (const question of messages) {
    const asker = byTurn.get(askingTurn(question) ?? '')
    if (!asker || asker === question) continue
    const needs = waitsFor.get(asker) ?? new Set<Row>()
    needs.add(question)
    for (const reply of messages) if (reply.turnId.startsWith(`agent_${question.id}_`) && reply !== asker) needs.add(reply)
    waitsFor.set(asker, needs)
  }
  if (!waitsFor.size) return messages
  const placed = new Set<Row>()
  const place = (row: Row) => {
    placed.add(row)
    for (const [asker, needs] of waitsFor) {
      if (!placed.has(asker) && passed.has(asker) && [...needs].every((need) => placed.has(need))) place(asker)
    }
  }
  const passed = new Set<Row>()
  for (const row of messages) {
    passed.add(row)
    if (![...waitsFor.get(row) ?? []].some((need) => !placed.has(need))) place(row)
  }
  return [...placed, ...messages.filter((row) => !placed.has(row))]
}

/** For each question one agent asked another in this thread: who was asked, and whether they have answered. */
export function askedAgents<Row extends AskRow>(
  messages: Row[],
  agentName: (principalId: string | undefined) => string | undefined,
  mentionedNames: (text: string, askerPrincipalId: string | undefined) => string[],
): Map<string, AskedAgent[]> {
  const asked = new Map<string, AskedAgent[]>()
  for (const question of messages) {
    const turn = askingTurn(question)
    const asker = turn ? messages.find((message) => message.turnId === turn && message.authorKind === 'agent') : undefined
    if (!asker) continue
    const agents = new Map<string, AskedAgent>(mentionedNames(question.content, question.authorPrincipalId)
      .map((name) => [name, { name, state: asker.status === 'generating' ? 'waiting' : 'asked' }]))
    for (const reply of messages) {
      if (!reply.turnId.startsWith(`agent_${question.id}_`)) continue
      const name = agentName(reply.authorPrincipalId) ?? 'Agent'
      agents.set(name, { name, state: reply.status === 'generating' ? 'waiting' : reply.status === 'error' ? 'failed' : 'replied' })
    }
    if (agents.size) asked.set(question.id, [...agents.values()])
  }
  return asked
}

/** Parts that put something of the agent's own in its reply: words, or a card for the person to answer. */
const SHOWS_SOMETHING = new Set(['data-native-agent-approval', 'data-native-agent-input'])

/** Replies that are only waiting for another agent's answer. "Waiting for Atlas" under the question already says so. */
export function silentlyWaiting<Row extends AskRow>(messages: Row[], asked: ReadonlyMap<string, AskedAgent[]>): Set<string> {
  const turns = new Set(messages.filter(({ id }) => asked.get(id)?.some(({ state }) => state === 'waiting')).map(askingTurn))
  return new Set(messages.filter((message) => message.status === 'generating' && turns.has(message.turnId)
    && !message.parts?.some((part) => (part.type === 'text' && part.text?.trim()) || SHOWS_SOMETHING.has(part.type ?? '')))
    .map(({ id }) => id))
}

export const ASKED_LABEL: Record<AskedAgent['state'], (name: string) => string> = {
  waiting: (name) => `Waiting for ${name}`,
  replied: (name) => `${name} replied`,
  failed: (name) => `${name} could not reply`,
  asked: (name) => `Asked ${name}`,
}
