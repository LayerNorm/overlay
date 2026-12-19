import React from 'react'
import { Pressable, View } from 'react-native'
import type { Theme } from '../../constants/theme'
import { AgentAvatar } from '../shell/AgentAvatar'
import { T } from '../shell/primitives'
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
  if (!matches.length) return null
  return (
    <View
      accessibilityRole="menu"
      style={{
        marginHorizontal: 12,
        marginBottom: 6,
        paddingVertical: 6,
        borderRadius: 18,
        borderCurve: 'continuous',
        backgroundColor: theme.surfaceElevated,
        borderWidth: 1,
        borderColor: theme.border,
      }}
    >
      {matches.map((candidate) => (
        <Pressable
          key={candidate.principalId}
          accessibilityRole="menuitem"
          accessibilityLabel={`${candidate.agent.name}, ${candidate.inThread ? 'in this thread' : 'add to this thread'}`}
          onPress={() => onPick(candidate)}
          style={({ pressed }) => ({
            flexDirection: 'row',
            alignItems: 'center',
            gap: 10,
            paddingHorizontal: 12,
            paddingVertical: 8,
            opacity: pressed ? 0.6 : 1,
          })}
        >
          <AgentAvatar agent={candidate.agent} dark={dark} foreground={theme.foreground} size={24} />
          <T numberOfLines={1} style={{ flex: 1, color: theme.foreground, fontSize: 15 }}>
            {candidate.agent.name}
          </T>
          <T style={{ color: theme.muted, fontSize: 13 }}>
            {candidate.inThread ? 'In this thread' : 'Add to this thread'}
          </T>
        </Pressable>
      ))}
    </View>
  )
}
