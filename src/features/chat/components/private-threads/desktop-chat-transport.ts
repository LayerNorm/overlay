import type { ChatTransport, UIMessage, UIMessageChunk } from 'ai'
import type { DesktopBridge, Input } from '@overlay/desktop-bridge'
import type { LocalThreadOwner } from '@/components/desktop/useLocalThreads'
import { legacyTurnMessages } from './legacy-desktop'
import { QUESTION_PART } from './private-thread-view'
import { PrivateTurnStream } from './private-turn-stream'
import { messageFiles } from './private-message-files'

export type PrivateTurnSettings = Pick<Input<'localThreads.send'>, 'model' | 'agent' | 'approvalMode' | 'questions' | 'memory'>
type TurnInput = Extract<Input<'localThreads.send'>, { input: unknown }>['input']

/** The desktop app didn't take the turn, so the page has to go back to what is saved. */
export class TurnNotSentError extends Error {
  constructor(message: string, readonly unsent: UIMessage | undefined) {
    super(message)
  }
}

/**
 * Sends a private thread's turn to the desktop app and reads its reply back as an AI SDK UI message stream. The reply
 * comes over the desktop bridge's event channel, never the network. Only the new message, or the answers to the latest
 * reply, is sent; the desktop app has the rest.
 */
export class DesktopChatTransport implements ChatTransport<UIMessage> {
  private settings: PrivateTurnSettings | null = null
  private turn: PrivateTurnStream | null = null

  constructor(private readonly options: {
    bridge: DesktopBridge
    owner: LocalThreadOwner
    threadId: string
    /** The desktop app has `localThreadPages`. */
    paged: boolean
  }) {}

  /** The model and agent the next turn uses; a model chosen after the page loaded applies to the next send. */
  applySettings(settings: PrivateTurnSettings | null): void {
    this.settings = settings
  }

  /** Whether this page started the turn, so its reply is already being read. */
  reads(turnId: string): boolean {
    return this.turn?.turnId === turnId
  }

  /**
   * For `onFinish`: reads the rest of a long reply, which goes on in another message. It waits until the finished
   * request is cleared, because starting one before that makes `useChat` abort it, and an abort stops the turn.
   */
  continueReply(resumeStream: () => Promise<void>): void {
    if (this.turn?.hasNext) queueMicrotask(() => void resumeStream())
  }

  async sendMessages({ messages, abortSignal }: Parameters<ChatTransport<UIMessage>['sendMessages']>[0]): Promise<ReadableStream<UIMessageChunk>> {
    const { bridge, owner, threadId, paged } = this.options
    const settings = this.settings
    const last = messages.at(-1)
    const unsent = last?.role === 'user' ? last : undefined
    if (!settings) throw new TurnNotSentError('Add a model key in Settings → Desktop to run private threads.', unsent)
    const turnId = `turn_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`
    const turn = new PrivateTurnStream(bridge, threadId, turnId)
    this.turn = turn
    const stream = turn.next()!
    this.stopOnAbort(turn, abortSignal)
    try {
      await bridge.call('localThreads.send', {
        owner, threadId, turnId, ...settings,
        ...(paged ? { input: turnInput(last) } : legacyTurnMessages(messages)),
      })
    } catch (error) {
      turn.close()
      throw new TurnNotSentError(error instanceof Error ? error.message : 'The message wasn’t sent.', unsent)
    }
    return stream
  }

  /**
   * The next message of a long reply. A reply that was running when the page opened is shown from disk when it ends;
   * there is no stream to rejoin.
   */
  async reconnectToStream({ abortSignal }: { abortSignal?: AbortSignal } = {}): Promise<ReadableStream<UIMessageChunk> | null> {
    const stream = this.turn?.next() ?? null
    if (stream && this.turn) this.stopOnAbort(this.turn, abortSignal)
    return stream
  }

  private stopOnAbort(turn: PrivateTurnStream, signal: AbortSignal | undefined): void {
    const { bridge, owner, threadId } = this.options
    signal?.addEventListener('abort', () => {
      turn.close()
      void bridge.call('localThreads.stop', { owner, threadId }).catch(() => undefined)
    }, { once: true })
  }
}

/** What this turn adds: the new message, or the answers the person just gave. */
export function turnInput(last: UIMessage | undefined): TurnInput {
  if (!last) throw new Error('There is nothing to send.')
  if (last.role === 'user') {
    const files = messageFiles(last)
    return {
      message: {
        id: last.id,
        text: last.parts.map(part => part.type === 'text' ? part.text : '').join(''),
        ...(files.length ? { files } : {}),
      },
    }
  }
  // Answered questions from earlier steps are already saved, so only the last step's are sent.
  const step = last.parts.slice(last.parts.findLastIndex(part => part.type === 'step-start') + 1)
  const answers = step.flatMap((part) => {
    const { type, state, toolCallId, output } = part as { type: string; state?: string; toolCallId?: string; output?: { answer?: unknown } }
    return type === QUESTION_PART && state === 'output-available' && toolCallId && typeof output?.answer === 'string'
      ? [{ toolCallId, answer: output.answer }] : []
  })
  return {
    ...(answers.length ? { answers } : {}),
    approvals: last.parts.flatMap((part) => {
      const { state, approval } = part as { state?: string; approval?: { id: string; approved?: boolean; reason?: string } }
      if (state !== 'approval-responded' || !approval) return []
      return [{ id: approval.id, approved: approval.approved === true, ...(approval.reason ? { reason: approval.reason } : {}) }]
    }),
  }
}
