'use client'

import { Fragment, useCallback, useRef, useState, type ReactNode } from 'react'
import { Folder } from 'lucide-react'
import { Button } from '@overlay/ui/primitives'
import { FLOATING_BAR_INSET } from '@/components/layout/FloatingBar'
import { useOverlayCapabilities } from '@/components/providers/CapabilitiesProvider'
import { savedFolderChange } from '@/shared/agents/folder-changes'
import { localPathName } from '@/shared/agents/local-paths'
import type { MentionItem } from '@/shared/knowledge/mention-types'
import { openSettings } from '@/shared/app/settings-location'
import type { MentionInputHandle } from '../chat-interface/MentionInput'
import { quoteReply } from '../chat/quote-reply'
import { useFocusComposerOnOpen } from '../chat/useComposerFocus'
import { ChatComposer } from '../ChatComposer'
import type { ReplyContext } from '../ChatComposerTypes'
import { RunsOnMenu } from '../ComposerMenus'
import { NearbyRows } from '../timeline/NearbyRow'
import { useChatMentions } from '../use-chat-mentions'
import { FolderChangeLine, messageWords, MoveStatus, READ_ONLY } from './MovedThreadParts'
import { PrivateAgentMessage, PrivateRow, PrivateUserMessage } from './PrivateThreadRows'
import { joinedReply, privateThreadWindowRows, waitsForPerson } from './private-thread-view'
import { NO_ATTACHMENTS, privateTurnMessage } from './private-turn'
import type { WorkspaceAgentLike } from './private-thread-types'
import { usePrivateThreadScroll } from './usePrivateThreadScroll'
import type { RemoteThread } from './useRemoteThread'

const NOOP = () => {}

/** A synced thread while the person continues it on its computer from here: the usual transcript and message box. */
export function RemoteThreadPanel({ workspaceId, copyId, remote, agent, blocked, computerName, folderName, earlier, cloudNeedsPlan, onCloud }: {
  workspaceId: string
  copyId: string
  remote: RemoteThread
  agent: WorkspaceAgentLike
  blocked?: ReactNode
  computerName: string
  folderName: string | null
  /** What the thread continues, above its first message. */
  earlier: ReactNode
  cloudNeedsPlan: boolean
  onCloud(): void
}) {
  const { messages, running, draft, answer, error } = remote
  const { capabilities } = useOverlayCapabilities()
  const { listRef, spacerRef, hasContentBelow, onScroll, jumpToLatest } = usePrivateThreadScroll({
    threadId: copyId, messages, sending: running && messages.at(-1)?.role === 'user', onScrolled: NOOP,
  })
  const textareaRef = useRef<MentionInputHandle | null>(null)
  useFocusComposerOnOpen(textareaRef, copyId)
  const [replyContext, setReplyContext] = useState<ReplyContext>(null)
  const { mentions, setMentions, handleMentionsChange, mentionCategories } = useChatMentions({ activeWorkspaceId: workspaceId })
  const quote = useCallback((text: string, from?: { author?: string; messageId?: string }) => {
    const next = quoteReply(text, from)
    if (!next) return
    setReplyContext(next)
    textareaRef.current?.focus()
  }, [])
  const last = messages.at(-1)
  const waiting = last?.role === 'assistant' && waitsForPerson(last)
  const canSend = remote.ready && !running && !blocked
  const send = () => {
    const turn = canSend ? privateTurnMessage(draft.text, [], [], mentions as MentionItem[], replyContext?.bodyForModel) : null
    if (!turn || turn === 'uploading') return
    setMentions([])
    setReplyContext(null)
    jumpToLatest()
    void remote.send(turn.text)
  }
  const { rows } = privateThreadWindowRows([], messages, { running, hasGap: false })
  return (
    <>
      <div className="relative min-h-0 flex-1">
        {hasContentBelow ? (
          <Button variant="ghost" type="button" onClick={jumpToLatest}
            className="absolute bottom-4 left-1/2 z-10 h-auto -translate-x-1/2 rounded-full bg-(--surface-elevated) px-3 py-1.5 text-xs font-medium text-(--foreground) shadow-lg transition-colors hover:bg-(--surface-subtle)">
            Jump to latest ↓
          </Button>
        ) : null}
        <div ref={listRef} onScroll={onScroll} className={`h-full overflow-y-auto overflow-x-hidden px-3 sm:px-4 ${FLOATING_BAR_INSET}`}>
          <div className="mx-auto flex min-h-full w-full max-w-4xl flex-col gap-4 pb-6 pt-2">
            {earlier}
            <NearbyRows scrollerRef={listRef}>
              {rows.map(({ key, messages: pieces }, index) => {
                const message = joinedReply(pieces)
                const latest = index === rows.length - 1
                return (
                  <Fragment key={key}>
                    <PrivateRow message={message} ids={pieces.map(({ id }) => id)} keep={index >= rows.length - 2} highlighted={false}>
                      {message.role === 'user' ? <PrivateUserMessage message={message} /> : (
                        <PrivateAgentMessage message={message} agent={agent} streaming={running && latest} latest={latest && remote.ready}
                          actions={{ ...READ_ONLY, onReply: (words?: string) => quote(words ?? messageWords(message), { author: agent.name, messageId: message.id }) }}
                          onApprove={(id, approved) => answer({ approvals: [{ id, approved }] })}
                          onAnswer={(toolCallId, text) => answer({ answers: [{ toolCallId, answer: text }] })} />
                      )}
                    </PrivateRow>
                    <FolderChangeLine change={savedFolderChange(pieces.at(-1)!, localPathName)} />
                  </Fragment>
                )
              })}
            </NearbyRows>
            {remote.lost ? <MoveStatus text={`Stopped because ${computerName} isn’t available`} /> : null}
            {/* Indented past the 36px avatar and 10px gap so it lines up with the reply text. */}
            {error && !running ? <p role="alert" className="pl-[46px] text-sm text-destructive">{error}</p> : null}
            <div ref={spacerRef} aria-hidden className="shrink-0" />
          </div>
        </div>
      </div>
      <ChatComposer
        mode="chat"
        surface={{ hideModeMenu: true, hideGenerationModes: true, textOnly: true, placeholder: 'What do you want to get done?', mentionCategories }}
        emptyState={{ showCenteredEmptyChat: false, greetingLine: '' }}
        attachments={NO_ATTACHMENTS}
        runtime={{
          composerNotice: null, isSendBlocked: !canSend || waiting, isActiveLoading: running, isTemporaryChat: false, blockedComposerContent: blocked,
          afterComposerContent: (
            <>
              <RunsOnMenu label={computerName} local disabled={running} hasCloud cloudNeedsPlan={cloudNeedsPlan} onCloud={onCloud}
                computers={[{ id: 'computer', name: computerName, online: true, selected: true, onSelect: NOOP }]}
                onSettings={() => openSettings('/app/settings?section=computers')} />
              <span title="The folder this thread works in" className="inline-flex h-6 min-w-0 max-w-[220px] items-center gap-1.5 px-1.5 text-[11px] text-(--muted-light)">
                <Folder size={13} strokeWidth={1.75} className="shrink-0" /><span className="truncate">{folderName ?? 'No folder'}</span>
              </span>
              <span className="flex-1" />
            </>
          ),
        }}
        inputState={{
          replyContext, setReplyContext, textareaRef, input: draft.text, inputRevision: draft.revision,
          onInputChange: remote.setText, onMentionsChange: handleMentionsChange, onPaste: NOOP, hasComposerText: Boolean(draft.text.trim()),
        }}
        toolState={{
          selectedToolIds: [], memoryEnabled: false, capabilities: { ...capabilities, memory: false, vectorSearch: false },
          onToggleTool: NOOP, onToggleMemory: NOOP, onRemoveTool: NOOP, canRequestTools: false,
        }}
        modeState={{
          generationChip: null, setGenerationChip: NOOP, showModeMenu: false,
          setShowModeMenu: NOOP, modeMenuRef: { current: null }, onNavigateMode: NOOP,
        }}
        actions={{ onStop: remote.stop, onSend: send }}
      />
    </>
  )
}
