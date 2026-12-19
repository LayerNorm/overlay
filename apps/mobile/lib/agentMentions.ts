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

/** Agents named with `@Name` anywhere in the message. */
export function mentionedAgents<M extends { agent: NamedAgent }>(text: string, candidates: readonly M[]): M[] {
  return candidates.filter((candidate) => text.includes(`@${candidate.agent.name}`))
}

