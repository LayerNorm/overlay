import React from 'react'
import type { Theme } from '../../constants/theme'
import { AgentAvatar } from '../shell/AgentAvatar'
import { MentionList } from '../chat/MentionList'
import type { MentionableAgent } from '../../lib/agentMentions'

export { insertMention, mentionedAgents, trailingMention, type MentionableAgent } from '../../lib/agentMentions'

/** Agents matching the `@name` being typed: those in the thread first, then those who would join it. */
export function AgentMentionList({
  query,
  candidates,
  theme,
  dark,
  onPick,
}: {
  query: string
  candidates: readonly MentionableAgent[]
  theme: Theme
  dark: boolean
  onPick: (candidate: MentionableAgent) => void
}) {
  const needle = query.toLowerCase()
  const matches = candidates
    .filter((candidate) => candidate.agent.name.toLowerCase().includes(needle))
    .sort((a, b) => Number(b.inThread) - Number(a.inThread))
    .slice(0, 6)
  return (
    <MentionList
      theme={theme}
      rows={matches.map((candidate) => ({
        id: candidate.principalId,
        name: candidate.agent.name,
        detail: candidate.inThread ? 'In this thread' : 'Add to this thread',
        avatar: <AgentAvatar agent={candidate.agent} dark={dark} foreground={theme.foreground} size={26} />,
        onPick: () => onPick(candidate),
      }))}
    />
  )
}
