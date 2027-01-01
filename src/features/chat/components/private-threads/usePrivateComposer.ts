'use client'

import { useCallback, useRef, useState } from 'react'
import type { useChat } from '@ai-sdk/react'
import type { DesktopBridge } from '@overlay/desktop-bridge'
import { toast } from '@overlay/ui/primitives'
import type { LocalThreadOwner } from '@/components/desktop/useLocalThreads'
import type { useChatAttachments } from '../useChatAttachments'
import type { PrivateTurnSettings, TurnNotSentError } from './desktop-chat-transport'
import type { LoadedThread } from './usePrivateThreadWindow'
import { privateTurnMessage } from './private-turn'
import { waitsForPerson } from './private-thread-view'
import { useComposerQueue, useComposerQueueControls } from '../chat/useComposerQueue'
import { useChatMentions } from '../use-chat-mentions'
import { useSwitchDraft, useThreadSwitchReady } from '@/components/desktop/ThreadSwitchBoundary'
import type { MentionInputHandle } from '../chat-interface/MentionInput'
import { quoteReply } from '../chat/quote-reply'
import type { ReplyContext } from '../ChatComposerTypes'
import { useFocusComposerOnOpen, useSlashFocusesComposer } from '../chat/useComposerFocus'
import { userMessageContent } from './private-message-files'

export function usePrivateComposer({
  bridge, owner, threadId, paged, chat, running, hostRunning, turnSettings, attachments, refresh, showLatest,
}: {
  bridge: DesktopBridge
  owner: LocalThreadOwner
  threadId: string
  paged: boolean
  chat: ReturnType<typeof useChat>
  running: boolean
  hostRunning: boolean
  turnSettings: PrivateTurnSettings | null
  attachments: ReturnType<typeof useChatAttachments>
  refresh: () => Promise<LoadedThread>
  showLatest: () => void
}) {
  const { messages, sendMessage, stop, setMessages } = chat
  // useChat reports transport rejection through onError and resolves sendMessage even on failure.
  const queuedSend = useRef<{ rejection?: TurnNotSentError } | null>(null)
  useThreadSwitchReady(true)
  const [input, setInput] = useState(useSwitchDraft() ?? '')
  const [inputRevision, setInputRevision] = useState(0)
  const textareaRef = useRef<MentionInputHandle | null>(null)
  const [replyContext, setReplyContext] = useState<ReplyContext>(null)
  const quote = useCallback((text: string, from?: { author?: string; messageId?: string }) => {
    const next = quoteReply(text, from)
    if (!next) return
    setReplyContext(next)
    textareaRef.current?.focus()
  }, [])
  const insertText = useCallback((text: string) => {
    setInput(text)
    setInputRevision((value) => value + 1)
    textareaRef.current?.focus()
  }, [])
  useSlashFocusesComposer(textareaRef)
  useFocusComposerOnOpen(textareaRef, threadId)
  const { attachedImages, pendingChatDocuments, clearAttachments } = attachments
  // The same @ picker as a cloud thread: people and agents, plus files, skills, apps and chats.
  const { mentions, setMentions, handleMentionsChange, mentionCategories } = useChatMentions({ activeWorkspaceId: owner.workspaceId })
  const clearDraft = useCallback(() => {
    setInput('')
    setMentions([])
    setInputRevision((value) => value + 1)
  }, [setMentions])
  const stopTurn = () => {
    void stop()
    // Also stop a turn reopened from disk or between streamed messages.
    if (hostRunning) void bridge.call('localThreads.stop', { owner, threadId }).catch(() => undefined)
  }
  const latest = messages.at(-1)
  const waiting = latest?.role === 'assistant' && waitsForPerson(latest)
  const queue = useComposerQueue({
    scope: { workspaceId: owner.workspaceId, conversationId: `${owner.userId}:${threadId}` },
    running,
    ready: Boolean(turnSettings) && !waiting,
    stop: stopTurn,
    send: async ({ text, mentions }) => {
      const turn = privateTurnMessage(text, [], [], mentions)
      if (!turn || turn === 'uploading') return false
      showLatest()
      const attempt: { rejection?: TurnNotSentError } = {}
      queuedSend.current = attempt
      try {
        await sendMessage(turn)
      } finally {
        queuedSend.current = null
      }
      if (!attempt.rejection) return true
      // Remove the optimistic message, leaving any newer draft alone. Don't retry a saved turn.
      const id = attempt.rejection.unsent?.id
      try {
        const saved = await refresh()
        return saved.messages.some(message => message.id === id)
      } catch {
        setMessages(current => current.filter(message => message.id !== id))
        return false
      }
    },
  })
  const controls = useComposerQueueControls({
    queue, running, clearDraft,
    readDraft: () => ({ text: input, mentions }),
    loadDraft: draft => {
      setInput(draft.text)
      setMentions(draft.mentions)
      setInputRevision(value => value + 1)
      textareaRef.current?.focus()
    },
    blockedReason: () => attachedImages.length || pendingChatDocuments.length || replyContext
      ? 'Only text and mentions can wait in the queue. Send attachments and replies to a message when the response finishes.'
      : null,
    notify: message => toast.message(message),
  })
  const send = useCallback(() => {
    if (running || !turnSettings) return
    const turn = privateTurnMessage(input, attachedImages, pendingChatDocuments, mentions, replyContext?.bodyForModel)
    if (turn === 'uploading') {
      toast.message('Wait for the files to finish uploading.')
      return
    }
    if (!turn) return
    clearDraft()
    setReplyContext(null)
    clearAttachments()
    showLatest()
    void sendMessage(turn)
  }, [attachedImages, clearAttachments, clearDraft, input, mentions, pendingChatDocuments, replyContext, running, sendMessage, showLatest, turnSettings])
  // A message the desktop app didn't take isn't in the thread, so it goes back in the box instead of only looking sent.
  const restoreUnsent = useCallback((error: TurnNotSentError) => {
    if (queuedSend.current) {
      queuedSend.current.rejection = error
      return
    }
    if (!paged) return
    const { unsent } = error
    const putBack = () => {
      const text = unsent ? userMessageContent(unsent).text : ''
      if (!text) return
      setInput((current) => current || text)
      setInputRevision((value) => value + 1)
    }
    refresh().then((latest) => {
      if (!latest.messages.some((message) => message.id === unsent?.id)) putBack()
    }, () => {
      if (!unsent) return
      setMessages((current) => current.filter((message) => message.id !== unsent.id))
      putBack()
    })
  }, [paged, refresh, setMessages])

  return {
    input, inputRevision, textareaRef, setInput, handleMentionsChange, mentionCategories, controls, restoreUnsent,
    replyContext, setReplyContext, quote, insertText,
    actions: {
      onStop: () => { queue.pause(); stopTurn() },
      onSend: send,
    },
  }
}
