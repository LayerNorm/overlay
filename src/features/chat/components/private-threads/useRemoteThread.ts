'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useMutation, useQueries, type RequestForQueries } from 'convex/react'
import { generateId, type UIMessage } from 'ai'
import type { FunctionReturnType } from 'convex/server'
import { toast } from '@overlay/ui/primitives'
import { api } from '../../../../../convex/_generated/api'
import type { Id } from '../../../../../convex/_generated/dataModel'
import { parseLocalThreadCopyBody } from '@/shared/agents/local-thread-copy'
import { remoteThreadError, remoteTurnError } from '@/shared/agents/remote-thread'
import { COMPUTER_PAGE_WINDOW_MS, computerPageOpen } from '@/shared/agents/your-computers'
import { turnInput } from './desktop-chat-transport'
import { privateReplyAnswered } from './private-thread-view'
import { withAnswers, type RemoteAnswers } from './remote-answers'

type State = NonNullable<FunctionReturnType<typeof api.agents.remoteThreads.state>>
export type RemoteAvailability = 'unknown' | 'online' | 'offline' | 'off' | 'removed'

const NO_ANSWERS: RemoteAnswers = { approvals: [], answers: [] }

export function remoteAvailability(computer: State['computer'] | undefined, now: number): RemoteAvailability {
  if (!computer) return 'unknown'
  if (!computer.known) return 'offline'
  if (computer.removed) return 'removed'
  if (computer.off) return 'off'
  return computerPageOpen(computer, now) ? 'online' : 'offline'
}

/** Where the last turn sent from a browser stands. */
export function remotePhase(command: State['command'] | undefined, now: number): 'idle' | 'running' | 'missed' | 'lost' | 'failed' {
  if (!command || command.status === 'done') return 'idle'
  if (command.status === 'failed') return 'failed'
  if (command.status === 'pending') return command.deadlineAt > now ? 'running' : 'missed'
  return command.seenAt > now - COMPUTER_PAGE_WINDOW_MS ? 'running' : 'lost'
}

/** The synced messages with the turn in progress after them. */
export function withRemoteTurn(saved: readonly UIMessage[], sent: { id: string; text: string } | null, bodies: readonly string[]): UIMessage[] {
  const messages = [...saved]
  const put = (message: UIMessage) => {
    const at = messages.findIndex(({ id }) => id === message.id)
    if (at === -1) messages.push(message)
    else messages[at] = message
  }
  if (sent && !messages.some(({ id }) => id === sent.id)) put({ id: sent.id, role: 'user', parts: [{ type: 'text', text: sent.text }] })
  for (const body of bodies) {
    const message = parseLocalThreadCopyBody(body)
    if (message) put(message as unknown as UIMessage)
  }
  return messages
}

/**
 * A synced thread continued on its computer from here (internal/develop/private-threads.md, "From a browser"): what the
 * person sends goes to the desktop app there, which runs it and sends the reply back.
 */
export function useRemoteThread({ workspaceId, copyId, saved, complete }: {
  workspaceId: string
  copyId: string
  saved: readonly UIMessage[]
  /** Every synced message is loaded, so the last one is the thread's last. */
  complete: boolean
}) {
  const scope = useMemo(() => ({ workspaceId, copyId: copyId as Id<'localThreadCopies'> }), [copyId, workspaceId])
  // Web deploys before Convex: until then this is an error, and the thread can only be read, as before.
  const result: unknown = useQueries(useMemo((): RequestForQueries => ({
    state: { query: api.agents.remoteThreads.state, args: scope },
  }), [scope])).state
  const state = result && !(result instanceof Error) ? result as State : undefined
  const sendCommand = useMutation(api.agents.remoteThreads.send)
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 5_000)
    return () => window.clearInterval(timer)
  }, [])
  const [chosen, setChosen] = useState(false)
  const [draft, setDraft] = useState({ text: '', revision: 0 })
  const [sending, setSending] = useState<{ id: string; text: string } | 'answers' | null>(null)
  const [answered, setAnswered] = useState<RemoteAnswers>(NO_ANSWERS)
  const mine = useRef<string | null>(null)

  const command = state?.command ?? undefined
  const phase = remotePhase(command, now)
  const availability = remoteAvailability(state?.computer, now)
  const running = sending !== null || phase === 'running'
  const putBack = useCallback((text: string) => {
    setDraft((current) => ({ text: current.text || text, revision: current.revision + 1 }))
  }, [])

  const messages = useMemo(() => {
    const input = command?.input
    const sent = sending && sending !== 'answers' ? sending
      : input?.kind === 'message' && (phase === 'running' || phase === 'lost') ? input : null
    return withRemoteTurn(saved, sent, command?.bodies ?? [])
  }, [command, phase, saved, sending])
  const last = messages.at(-1)
  const shown = useMemo(() => {
    const next = last ? withAnswers(last, answered) : undefined
    return next && next !== last ? [...messages.slice(0, -1), next] : messages
  }, [answered, last, messages])

  const post = useCallback(async (input: Parameters<typeof sendCommand>[0]['input']) => {
    const commandId = crypto.randomUUID()
    mine.current = commandId
    await sendCommand({ ...scope, commandId, input })
  }, [scope, sendCommand])

  const send = useCallback(async (text: string) => {
    const message = { id: generateId(), text }
    setSending(message)
    setDraft((current) => ({ text: '', revision: current.revision + 1 }))
    try {
      await post({ kind: 'message', ...message })
      setNow(Date.now())
    } catch (error) {
      putBack(text)
      toast.error(remoteThreadError(error))
    } finally {
      setSending(null)
    }
  }, [post, putBack])

  /** Sent once everything the reply waits for is answered, as on the computer itself. */
  const answer = useCallback((next: Partial<RemoteAnswers>) => {
    if (!last || running) return
    const all = { approvals: [...answered.approvals, ...next.approvals ?? []], answers: [...answered.answers, ...next.answers ?? []] }
    setAnswered(all)
    const reply = withAnswers(last, all)
    if (!privateReplyAnswered({ messages: [reply] })) return
    const input = turnInput(reply)
    if (!('approvals' in input)) return
    setSending('answers')
    void post({
      kind: 'answers', approvals: input.approvals.map(({ id, approved }) => ({ id, approved })), answers: input.answers ?? [],
    }).then(() => setNow(Date.now()), (error: unknown) => {
      setAnswered(NO_ANSWERS)
      toast.error(remoteThreadError(error))
    }).finally(() => setSending(null))
  }, [answered, last, post, running])

  const stop = useCallback(() => {
    void sendCommand({ ...scope, commandId: crypto.randomUUID(), input: { kind: 'stop' } })
      .catch((error: unknown) => toast.error(remoteThreadError(error)))
  }, [scope, sendCommand])

  // One that never ran goes back in the box it was sent from, and answers can be given again.
  const failure = phase === 'missed' ? 'COMPUTER_OFFLINE' : phase === 'failed' ? command?.error ?? 'COMPUTER_OFFLINE' : null
  const failedInput = failure ? command?.input : null
  useEffect(() => {
    if (!failedInput || !command || mine.current !== command.id) return
    mine.current = null
    if (failedInput.kind === 'message') putBack(failedInput.text)
    setAnswered(NO_ANSWERS)
  }, [command, failedInput, putBack])

  return {
    availability,
    continuing: availability === 'online' && (chosen || phase === 'running'),
    start: () => setChosen(true),
    ready: complete,
    running,
    messages: shown,
    lost: phase === 'lost',
    error: failure && failure !== 'STOPPED' ? remoteTurnError(failure) : null,
    draft, setText: useCallback((text: string) => setDraft((current) => ({ ...current, text })), []),
    send, answer, stop,
  }
}

export type RemoteThread = ReturnType<typeof useRemoteThread>
