'use client'

import { useRef, useState } from 'react'
import { toast } from '@overlay/ui/primitives'
import { overlayAppClient } from '@/shared/app/overlay-app-client'
import { decodeRunQuestions } from '@layernorm/overlay-agent-bridge-protocol/run-questions'
import type { NativeRunCommandScope } from './native-personal-lifecycle'
import { RunQuestions } from './RunQuestions'

export function RunInputRequest({ conversationId, runId, token, question, refresh, canRespond = true,
  nativeScope, isCurrentRequest, alreadySubmitted = false, onSubmitted }: {
  conversationId: string
  runId: string
  token: string
  question: string
  refresh?: () => Promise<unknown>
  canRespond?: boolean
  nativeScope?: NativeRunCommandScope
  isCurrentRequest?: () => boolean
  alreadySubmitted?: boolean
  onSubmitted?: () => void
}) {
  const [submitting, setSubmitting] = useState(false)
  const [submitted, setSubmitted] = useState(false)
  const pending = useRef(false)
  const questions = decodeRunQuestions(question)

  const submit = async (text: string) => {
    const currentRequest = () => !nativeScope?.enabled || (
      nativeScope.isCurrentScope() && (isCurrentRequest?.() ?? true)
    )
    if (!text || !canRespond || pending.current || submitted || alreadySubmitted || !currentRequest()) return
    pending.current = true
    setSubmitting(true)
    try {
      const result = await overlayAppClient.conversations.submitRunInput({
        conversationId, agentRunId: runId, token, text,
      })
      if (!result.success) throw new Error('Could not send your reply.')
    } catch (error) {
      if (!currentRequest()) return
      pending.current = false
      setSubmitting(false)
      toast.error(nativeScope?.enabled
        ? 'Could not send your reply.'
        : error instanceof Error ? error.message : 'Could not send your reply.')
      return
    }
    if (!currentRequest()) return
    onSubmitted?.()
    setSubmitted(true)
    setSubmitting(false)
    try {
      await refresh?.()
    } catch {
      if (currentRequest()) toast.error('Your reply was sent, but the run could not be refreshed.')
    }
  }

  if (!canRespond) {
    return (
      <div className="mb-2 rounded-xl border border-(--border) bg-card p-4">
        {questions.map(({ prompt }) => <p key={prompt} className="text-[15px] leading-[22px] font-medium text-foreground">{prompt}</p>)}
        <p className="mt-2 text-xs text-(--muted)" role="status">Waiting for the person who started this run.</p>
      </div>
    )
  }
  if (submitted || alreadySubmitted) return <p className="mb-2 text-xs text-(--muted)" role="status">Answer sent. Continuing…</p>
  return <RunQuestions questions={questions} disabled={submitting} onAnswer={(text) => void submit(text)} />
}
