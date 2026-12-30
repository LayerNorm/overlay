import React, { useEffect, useState } from 'react'
import { View } from 'react-native'
import { useTheme } from '../../hooks/useTheme'
import { agentBubbleColors } from '../../lib/agentBubbleColors'
import { messageText } from '../../lib/messageText'
import { watchAgentMessages, type AgentRecord } from '../../services/agentThreadService'
import { loadChat, loadChatSnapshot } from '../../services/chatStorage'
import { T } from '../shell/primitives'
import { Bubble, PlainText, ReplyText } from './bubbles'

export const PEEK_HEIGHT = 340
const SHOWN = 6
type Line = { id: string; mine: boolean; written: boolean; text: string }

/** The last few messages of a conversation, shown while its row is held. Looking doesn't mark anything as read. */
export function ConversationPeek({ id, personal = false, workspaceId, me, title, picture, agent }: {
  id: string
  /** A chat of your own with Overlay. */
  personal?: boolean
  workspaceId: string | null
  /** Your principal, so your own messages sit on the right. */
  me?: string
  title: string
  picture: React.ReactNode
  agent?: AgentRecord
}) {
  const { theme, isDark } = useTheme()
  const [lines, setLines] = useState<Line[] | null>(null)
  useEffect(() => {
    let active = true
    if (personal) {
      const show = (chat: Awaited<ReturnType<typeof loadChat>>) => {
        if (!active || !chat) return
        setLines(chat.messages.slice(-SHOWN).map((message) => ({
          id: message.id, mine: message.role === 'user', written: message.role !== 'user',
          text: message.content || message.responses?.find((response) => response.content)?.content || '',
        })))
      }
      void loadChatSnapshot(id).then(async (saved) => {
        show(saved)
        show(await loadChat(id, workspaceId ?? undefined))
      }).catch(() => undefined)
      return () => { active = false }
    }
    if (!workspaceId) return
    const messages = watchAgentMessages(workspaceId, id, (loaded) => {
      if (!active || !loaded) return
      setLines(loaded.messages.filter((message) => !message.deletedAt && message.authorKind !== 'system').slice(-SHOWN).map((message) => ({
        id: message.id, mine: message.authorKind === 'human' && (!me || message.authorPrincipalId === me), written: message.authorKind !== 'human', text: messageText(message),
      })))
    }, () => undefined)
    return () => {
      active = false
      messages.stop()
    }
  }, [id, me, personal, workspaceId])
  const background = isDark ? '#141417' : (theme.background as string)
  const bubble = agentBubbleColors(agent ?? {}, isDark)
  return (
    <View style={{ height: PEEK_HEIGHT, backgroundColor: background, overflow: 'hidden' }}>
      {/* Held by its bottom edge, so a long last message shows its end. */}
      <View style={{ position: 'absolute', left: 0, right: 0, bottom: 0, gap: 8, paddingHorizontal: 14, paddingBottom: 14 }}>
        {(lines ?? []).filter((line) => line.text).map((line) => line.written
          ? <ReplyText key={line.id} text={line.text.length > 1_200 ? `…${line.text.slice(-1_200)}` : line.text} theme={theme} dark={isDark} />
          : (
            <Bubble key={line.id} mine={line.mine} background={line.mine ? bubble.background : theme.surfaceSubtle as string}>
              <PlainText text={line.text} color={line.mine ? bubble.text : theme.foreground as string} />
            </Bubble>
          ))}
      </View>
      <View style={{ position: 'absolute', top: 0, left: 0, right: 0, height: 52, flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 14, backgroundColor: background }}>
        {picture}
        <T numberOfLines={1} style={{ flex: 1, color: theme.foreground, fontSize: 16, fontFamily: 'GeistSemibold' }}>{title}</T>
      </View>
    </View>
  )
}
