/** Typing and resolving @mentions of agents in an agent thread's composer. */
import type { AgentIdentity } from '../components/agents/AgentThreadViews'

type NamedAgent = { name: string }

/** An agent the composer can @mention: one already in this thread, or one of its scope that would join it. */
export type MentionableAgent<A extends NamedAgent = AgentIdentity> = { principalId: string; agent: A; inThread: boolean }

/** The `@name` being typed at the end of the message, or null. */
export function trailingMention(text: string): string | null {
  const match = /(?:^|\s)@([^\s@]*)$/.exec(text)
  return match ? match[1] : null
}

/** Replaces the `@name` being typed with the picked agent's full name. */
export function insertMention(text: string, name: string): string {
  return text.replace(/@([^\s@]*)$/, `@${name} `)
}

/**
 * The picked agents whose `@Name` is still in the message, as a whole name (after a space, and not followed by more of a word). Only agents
 * the person picked from the list count, so an agent whose name is a prefix of another's is never brought in by accident.
 */
export function mentionedAgents<M extends { principalId: string; agent: NamedAgent }>(text: string, picked: readonly M[]): M[] {
  const kept = new Map<string, M>()
  for (const candidate of picked) {
    const name = `@${candidate.agent.name}`
    const whole = (at: number) => (at === 0 || /\s/.test(text.charAt(at - 1)))
      && !/[\p{L}\p{N}_-]/u.test(text.charAt(at + name.length))
    let at = text.indexOf(name)
    while (at !== -1 && !whole(at)) at = text.indexOf(name, at + 1)
    if (at !== -1) kept.set(candidate.principalId, candidate)
  }
  return [...kept.values()]
}

