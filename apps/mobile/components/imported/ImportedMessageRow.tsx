import React, { useState } from 'react'
import { View } from 'react-native'
import { IMPORTED_CHAT_SOURCE_NAMES, type ImportedChatSource, type ImportedMessage } from '@overlay/desktop-bridge/imported-chats'
import { chatDay, plural } from '../../../../src/shared/chat-import/apps'
import type { Theme } from '../../constants/theme'
import { AuthorName, Bubble, PlainText, ReplyText, WorkRow, WorkSteps, type BubbleColors } from '../chat/bubbles'
import { T } from '../shell/primitives'

/** One message of a chat from another AI app. `source` names the app over its first reply. */
export function ImportedMessageRow({ message, mine, source, theme, dark }: { message: ImportedMessage; mine: BubbleColors; source?: ImportedChatSource; theme: Theme; dark: boolean }) {
  const [open, setOpen] = useState(false)
  const own = message.role === 'user'
  const actions = message.actions ?? []
  return (
    <View style={{ gap: 4, alignItems: own ? 'flex-end' : 'stretch' }}>
      {source ? <AuthorName name={[IMPORTED_CHAT_SOURCE_NAMES[source], message.at ? chatDay(message.at) : ''].filter(Boolean).join(' · ')} theme={theme} /> : null}
      {message.files?.length ? <T style={{ color: theme.muted, fontSize: 13, paddingHorizontal: 15 }}>{message.files.join(', ')}</T> : null}
      {!message.text ? null : own
        ? <Bubble mine background={mine.background}><PlainText text={message.text} color={mine.text} /></Bubble>
        : <ReplyText text={message.text} theme={theme} dark={dark} />}
      {actions.length ? (
        <View>
          <WorkRow label={plural(actions.length, 'step')} expanded={open} onToggle={() => setOpen(!open)} theme={theme} />
          {open ? <WorkSteps open theme={theme}>{actions.map((action, index) => <T key={index} style={{ color: theme.muted, fontSize: 14, lineHeight: 20 }}>{action}</T>)}</WorkSteps> : null}
        </View>
      ) : null}
    </View>
  )
}
