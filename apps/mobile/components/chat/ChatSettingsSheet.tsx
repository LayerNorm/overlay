import React, { useCallback, useState } from 'react'
import { ScrollView, StyleSheet, View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import * as Clipboard from 'expo-clipboard'
import type { CapabilityCheck, ChatModel } from '@overlay/app-core'
import type { ReasoningLevel } from '@overlay/chat-core'
import type { ChatToolRequestId } from '../../../../src/shared/chat/tool-requests'
import { EXPORT_FORMATS, type ExportMessage } from '../../../../src/shared/export/text'
import { buildWorkspaceHref } from '../../../../src/shared/workspaces/routing'
import { useChatExport } from '../../hooks/useChatExport'
import { useLiveResource } from '../../hooks/useLiveResource'
import { chatToolOptionsForCapabilities } from '../../lib/chatTools'
import { hapticNotify } from '../../lib/haptics'
import { AUTH_BASE_URL } from '../../services/appConfig'
import { readWholeChat } from '../../services/chatStorage'
import { setConversationShareVisibility } from '../../services/conversationActionsService'
import { api, type Id } from '../../services/convexClient'
import { ChoiceSheet } from '../ui/ChoiceSheet'
import { Group, GroupRow } from '../ui/Grouped'
import { NativePageSheet } from '../ui/NativePageSheet'
import { useChange } from '../ui/SettingsPage'
import DocumentMaker from './DocumentMaker.dom'
import { ThinkingChoice } from './ThinkingChoice'

interface Props {
  visible: boolean
  onClose: () => void
  /** Null for a chat that isn't saved: a new or temporary one. */
  chatId: string | null
  workspaceId: string | null
  title: string
  /** What is on screen, for a chat that isn't saved. */
  messages: ExportMessage[]
  modelLabel: string
  model: ChatModel | undefined
  thinking: ReasoningLevel | undefined
  capabilities: CapabilityCheck
  selectedToolIds: readonly ChatToolRequestId[]
  onChooseModel: () => void
  onThinking: (level: ReasoningLevel) => void
  onToggleTool: (id: ChatToolRequestId) => void
  onRename: () => void
  onArchive: () => void
}

/** Everything about one chat: its model, tools, public link, and ways to copy or save it. */
export function ChatSettingsSheet(props: Props) {
  return (
    <NativePageSheet full title="This chat" visible={props.visible} onClose={props.onClose}>
      {props.visible ? <ChatSettings {...props} /> : null}
    </NativePageSheet>
  )
}

function ChatSettings({ chatId, workspaceId, title, messages, modelLabel, model, thinking, capabilities, selectedToolIds,
  onChooseModel, onThinking, onToggleTool, onRename, onArchive }: Props) {
  const { bottom } = useSafeAreaInsets()
  const saved = chatId && workspaceId ? { workspaceId, conversationId: chatId as Id<'conversations'> } : null
  const [saving, setSaving] = useState(false)
  const read = useCallback(async () => chatId ? readWholeChat(chatId, workspaceId ?? undefined) : messages, [chatId, messages, workspaceId])
  const { busy, copied, job, onDone, onFail, copy, save } = useChatExport(title, read)
  const tools = chatToolOptionsForCapabilities(capabilities)
  const empty = !chatId && !messages.length
  return (
    <ScrollView style={styles.page} contentContainerStyle={[styles.content, { paddingBottom: bottom + 24 }]} showsVerticalScrollIndicator={false}>
      <Group>
        <GroupRow symbol="cpu" title="Model" value={modelLabel} onPress={onChooseModel} />
        <ThinkingChoice model={model} value={thinking} onChange={onThinking} />
      </Group>
      {tools.length ? (
        <Group label="Tools" hint="Asks for these with each message, until you turn them off.">
          {tools.map(tool => (
            <GroupRow key={tool.id} symbol={tool.symbol} title={tool.label} on={selectedToolIds.includes(tool.id)} onToggle={() => onToggleTool(tool.id)} />
          ))}
        </Group>
      ) : null}
      {saved ? <PublicLink {...saved} /> : null}
      {empty ? null : (
        <Group>
          <GroupRow symbol={copied ? 'checkmark' : 'doc.on.doc'} title={busy === 'copy' ? 'Copying…' : copied ? 'Chat copied' : 'Copy the whole chat'} chevron={false} disabled={busy !== null} onPress={() => void copy()} />
          <GroupRow symbol="square.and.arrow.down" title={busy && busy !== 'copy' ? 'Making the file…' : 'Save as'} disabled={busy !== null} onPress={() => setSaving(true)} />
          {saved ? <CopyRow symbol="link" title="Copy link to this chat" copied="Link copied"
            text={`${AUTH_BASE_URL}${buildWorkspaceHref(saved.workspaceId, `/app/chat?view=personal&id=${saved.conversationId}`)}`} /> : null}
        </Group>
      )}
      {saved ? (
        <Group>
          <GroupRow symbol="pencil" title="Rename" chevron={false} onPress={onRename} />
          <GroupRow symbol="archivebox" title="Archive" chevron={false} onPress={onArchive} />
        </Group>
      ) : null}
      <ChoiceSheet visible={saving} title="Save as" onClose={() => setSaving(false)}>
        <Group inset={16}>
          {EXPORT_FORMATS.map(({ format, label, detail }) => (
            <GroupRow key={format} title={label} detail={detail} chevron={false} onPress={() => {
              setSaving(false)
              // The share sheet can only open once this one has closed.
              setTimeout(() => void save(format), 400)
            }} />
          ))}
        </Group>
      </ChoiceSheet>
      {job ? (
        <View pointerEvents="none" accessibilityElementsHidden style={styles.hidden}>
          <DocumentMaker job={job} onDone={onDone} dom={{ onError: onFail, onHttpError: onFail, scrollEnabled: false, style: { flex: 1 } }} />
        </View>
      ) : null}
    </ScrollView>
  )
}

/** Lets anyone with the link read the chat, and stops it again. */
function PublicLink({ workspaceId, conversationId }: { workspaceId: string; conversationId: Id<'conversations'> }) {
  const chat = useLiveResource(api.chat.personal.getSummary, { workspaceId, conversationId }).data
  const { shown, change } = useChange()
  const on = shown('public', chat?.shareVisibility === 'public')
  return (
    <Group label="Share" hint={on ? 'Turning this off stops every link you have sent.' : undefined}>
      <GroupRow symbol="globe" title="Anyone with the link" detail={on ? 'Can read this chat' : 'Off'} on={on} disabled={!chat}
        onToggle={next => void change('public', next, () => setConversationShareVisibility(conversationId, next ? 'public' : 'private'))} />
      {on && chat?.shareToken ? <CopyRow symbol="doc.on.doc" title="Copy public link" copied="Link copied" text={`${AUTH_BASE_URL}/share/c/${chat.shareToken}`} /> : null}
    </Group>
  )
}

function CopyRow({ symbol, title, copied, text }: { symbol: string; title: string; copied: string; text: string }) {
  const [last, setLast] = useState<string | null>(null)
  const done = last === text
  return <GroupRow symbol={done ? 'checkmark' : symbol} title={done ? copied : title} chevron={false} onPress={() => {
    void Clipboard.setStringAsync(text).then(() => { hapticNotify(); setLast(text) }).catch(() => {})
  }} />
}

const styles = StyleSheet.create({
  page: { flex: 1 },
  content: { paddingHorizontal: 16, paddingTop: 4, gap: 22 },
  hidden: { position: 'absolute', width: 1, height: 1, opacity: 0 },
})
