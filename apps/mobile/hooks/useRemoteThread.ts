import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Alert } from 'react-native'
import type { FunctionArgs } from 'convex/server'
import { remoteThreadError, remoteTurnError } from '../../../src/shared/agents/remote-thread'
import { remoteAvailability, remotePhase, withRemoteTurn } from '../../../src/shared/agents/remote-thread-state'
import {
  NO_REMOTE_ANSWERS, privateReplyAnswered, replyAnswers, withAnswers, type RemoteAnswers, type SyncedMessage,
} from '../../../src/shared/agents/synced-thread-messages'
import { remoteId } from '../lib/syncedThread'
import { api, mutateConvex, type Id } from '../services/convexClient'
import { useLiveResource } from './useLiveResource'
import { useNow } from './useNow'

/**
 * A synced thread continued on its computer from the phone (internal/develop/private-threads.md, "From a browser"): what
 * the person sends goes to the desktop app there, which runs it and sends the reply back. Web: `useRemoteThread.ts`.
 */
export function useRemoteThread({ workspaceId, copyId, saved, complete }: {
  workspaceId: string
  copyId: string
  saved: readonly SyncedMessage[]
  /** Every synced message is loaded, so the last one is the thread's last. */
  complete: boolean
}) {
  const scope = useMemo(() => ({ workspaceId, copyId: copyId as Id<'localThreadCopies'> }), [copyId, workspaceId])
  const { data: state } = useLiveResource(api.agents.remoteThreads.state, scope)
  const ticking = useNow(5_000)
  const [sentAt, setSentAt] = useState(0)
  const now = Math.max(ticking, sentAt)
  const [chosen, setChosen] = useState(false)
  const [draft, setDraft] = useState('')
  const [sending, setSending] = useState<{ id: string; text: string } | 'answers' | null>(null)
  const [answered, setAnswered] = useState<RemoteAnswers>(NO_REMOTE_ANSWERS)
  const mine = useRef<string | null>(null)

  const command = state?.command ?? undefined
  const phase = remotePhase(command, now)
  const availability = remoteAvailability(state?.computer, now)
  const running = sending !== null || phase === 'running'
  const putBack = useCallback((text: string) => setDraft((current) => current || text), [])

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

  const post = useCallback(async (input: FunctionArgs<typeof api.agents.remoteThreads.send>['input']) => {
    const commandId = remoteId()
    mine.current = commandId
    await mutateConvex(api.agents.remoteThreads.send, { ...scope, commandId, input })
    setSentAt(Date.now())
  }, [scope])

  const send = async () => {
    const text = draft.trim()
    if (!text || running) return
    const message = { id: remoteId(), text }
    setSending(message)
    setDraft('')
    try {
      await post({ kind: 'message', ...message })
    } catch (error) {
      putBack(text)
      Alert.alert('Not sent', remoteThreadError(error))
    } finally {
      setSending(null)
    }
  }

  /** Sent once everything the reply waits for is answered, as on the computer itself. */
  const answer = async (next: Partial<RemoteAnswers>) => {
    if (!last || running) return
    const all = { approvals: [...answered.approvals, ...next.approvals ?? []], answers: [...answered.answers, ...next.answers ?? []] }
    setAnswered(all)
    const reply = withAnswers(last, all)
    if (!privateReplyAnswered({ messages: [reply] })) return
    setSending('answers')
    try {
      await post({ kind: 'answers', ...replyAnswers(reply) })
    } catch (error) {
      setAnswered(NO_REMOTE_ANSWERS)
      Alert.alert('Not sent', remoteThreadError(error))
    } finally {
      setSending(null)
    }
  }

  const stop = () => {
    void mutateConvex(api.agents.remoteThreads.send, { ...scope, commandId: remoteId(), input: { kind: 'stop' } })
      .catch((error: unknown) => Alert.alert('Not stopped', remoteThreadError(error)))
  }

  // One that never ran goes back in the box it was sent from, and answers can be given again.
  const failure = phase === 'missed' ? 'COMPUTER_OFFLINE' : phase === 'failed' ? command?.error ?? 'COMPUTER_OFFLINE' : null
  const failedInput = failure ? command?.input : null
  useEffect(() => {
    if (!failedInput || !command || mine.current !== command.id) return
    mine.current = null
    // eslint-disable-next-line react-hooks/set-state-in-effect -- The computer's answer gives the message back.
    if (failedInput.kind === 'message') putBack(failedInput.text)
    setAnswered(NO_REMOTE_ANSWERS)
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
    draft, setDraft, send, answer, stop,
  }
}
