import React, { useRef, useState } from 'react'
import { Pressable, TextInput, View } from 'react-native'
import { Image } from 'expo-image'
import Animated, { useAnimatedStyle, withTiming } from 'react-native-reanimated'
import { describeToolApproval } from '@overlay/chat-core'
import type { RunQuestion } from '@layernorm/overlay-agent-bridge-protocol/run-questions'
import type { WorkItem, WorkPerson } from '@overlay/app-core'
import type { NeedsYouItem } from '../../../../src/shared/attention/needs-you'
import { useTheme } from '../../hooks/useTheme'
import { activityPreview } from '../../lib/activity'
import { decodeRunQuestions, formatRunAnswers } from '../../lib/agentThread'
import { hapticNotify, hapticSelect } from '../../lib/haptics'
import { listTimeLabel } from '../../lib/replyBubbles'
import { draftAnswer, pickChoice, writeAnswer } from '../agents/AgentQuestionCard'
import { cardInset } from '../chat/cards'
import { Fold } from '../motion/Fold'
import { Press } from '../motion/Press'
import { AgentAvatar, type AgentAvatarIdentity } from '../shell/AgentAvatar'
import { T } from '../shell/primitives'
import { SlideButton } from './SlideButton'
import { WorkAvatar, workError } from './WorkParts'
import { DismissSheet } from './WorkSheets'

export type Ask = Extract<NeedsYouItem, { kind: 'question' | 'approval' }>

/** How long the picked answer stays on the card before it goes, so you see what you chose. */
const PICKED_MS = 420

/** Who asks, when, and what. Tapping the top opens where it came from. */
function Card({ face, name, at, opens, onOpen, title, error, children }: {
  face: React.ReactNode
  name: string
  at: number
  /** What tapping the top opens, for a screen reader. */
  opens: string
  onOpen: () => void
  title?: string
  error?: string
  children: React.ReactNode
}) {
  const { theme } = useTheme()
  return (
    <View style={{ marginHorizontal: 16, marginBottom: 12, padding: 16, borderRadius: 26, borderCurve: 'continuous', backgroundColor: theme.surfaceSubtle }}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={[name, title, listTimeLabel(at)].filter(Boolean).join(', ')}
        accessibilityHint={opens}
        onPress={onOpen}
        style={({ pressed }) => ({ opacity: pressed ? 0.6 : 1 })}
      >
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, paddingBottom: 9 }}>
          {face}
          <T numberOfLines={1} style={{ flex: 1, color: theme.muted, fontSize: 14 }}>{name}</T>
          <T style={{ color: theme.mutedLight, fontSize: 13, fontVariant: ['tabular-nums'] }}>{listTimeLabel(at)}</T>
        </View>
        {title ? <Title>{title}</Title> : null}
      </Pressable>
      {children}
      {error ? <T accessibilityRole="alert" style={{ color: theme.foreground, fontSize: 14, lineHeight: 20, paddingTop: 10 }}>{error}</T> : null}
    </View>
  )
}

function Title({ children }: { children: string }) {
  const { theme } = useTheme()
  return <T style={{ color: theme.foreground, fontSize: 18, lineHeight: 24, fontFamily: 'GeistMedium', letterSpacing: -0.3 }}>{children}</T>
}

function Quiet({ children }: { children: string }) {
  const { theme } = useTheme()
  return <T style={{ color: theme.muted, fontSize: 15, lineHeight: 21, paddingTop: 4 }}>{children}</T>
}

function CardAction({ label, primary = false, disabled = false, onPress }: { label: string; primary?: boolean; disabled?: boolean; onPress: () => void }) {
  const { theme, isDark } = useTheme()
  return (
    <Press
      accessibilityLabel={label}
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={onPress}
      style={{ flex: 1, height: 46, borderRadius: 23, alignItems: 'center', justifyContent: 'center', backgroundColor: primary ? (isDark ? '#4b4b54' : '#0a0a0a') : cardInset(isDark) }}
    >
      <T style={{ color: primary ? (isDark ? '#f5f5f5' : '#ffffff') : theme.foreground, fontSize: 15.5, fontFamily: 'GeistMedium', opacity: disabled ? 0.4 : 1 }}>{label}</T>
    </Press>
  )
}

/** One line under a slider for the other answer. */
function Decline({ label, disabled, onPress }: { label: string; disabled: boolean; onPress: () => void }) {
  const { theme } = useTheme()
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => ({ height: 44, marginBottom: -8, alignItems: 'center', justifyContent: 'center', opacity: disabled ? 0.4 : pressed ? 0.6 : 1 })}
    >
      <T style={{ color: theme.muted, fontSize: 15.5, fontFamily: 'GeistMedium' }}>{label}</T>
    </Pressable>
  )
}

function useAnswer() {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const lock = useRef(false)
  const answer = async (action: () => Promise<unknown>, failed: string) => {
    if (lock.current) return false
    lock.current = true
    setBusy(true)
    setError('')
    try {
      await action()
      hapticNotify()
      return true
    } catch (reason) {
      setError(workError(reason, failed))
      setBusy(false)
      return false
    } finally {
      lock.current = false
    }
  }
  return { busy, error, answer }
}

/** An agent that can't go on without an answer. A simple choice is one tap. */
export function QuestionCard({ ask, agent, onOpen, onAnswer, onSettled }: {
  ask: Extract<Ask, { kind: 'question' }>
  agent: AgentAvatarIdentity
  onOpen: () => void
  onAnswer: (text: string) => Promise<unknown>
  onSettled: () => void
}) {
  const { theme, isDark } = useTheme()
  const questions = decodeRunQuestions(ask.question)
  const [drafts, setDrafts] = useState<Record<number, { chosen: string[]; written: string }>>({})
  const { busy, error, answer } = useAnswer()
  const answers = questions.map((_, index) => draftAnswer(drafts[index]))
  const valid = questions.every((question, index) => question.optional || answers[index]!.length > 0)
  const only = questions.length === 1 ? questions[0]! : null
  const oneTap = Boolean(only?.choices?.length && !only.multiple)
  const writing = questions.some((_, index) => drafts[index]?.written.trim())

  const send = async (given: string[][]) => {
    const seen = new Promise((resolve) => setTimeout(resolve, PICKED_MS))
    if (!await answer(() => onAnswer(formatRunAnswers(questions, given).trim()), 'Could not send your answer. Try again.')) {
      if (oneTap) setDrafts((old) => ({ 0: { chosen: [], written: old[0]?.written ?? '' } }))
      return
    }
    await seen
    onSettled()
  }
  return (
    <Card
      face={<AgentAvatar agent={agent} dark={isDark} foreground={theme.foreground} size={28} />}
      name={agent.name}
      at={ask.requestedAt}
      opens="Opens the thread"
      onOpen={onOpen}
      title={only?.prompt}
      error={error}
    >
      {questions.map((question, index) => (
        <View key={index} style={{ paddingTop: only || !index ? 0 : 16 }}>
          {only ? null : <Title>{question.prompt}</Title>}
          {question.description ? <Quiet>{question.description}</Quiet> : null}
          {question.multiple && question.choices?.length ? <Quiet>Choose any that apply</Quiet> : null}
          <Choices
            question={question}
            draft={drafts[index] ?? { chosen: [], written: '' }}
            disabled={busy}
            onPick={(label) => {
              hapticSelect()
              const next = pickChoice(drafts[index] ?? { chosen: [], written: '' }, label, Boolean(question.multiple))
              setDrafts({ ...drafts, [index]: next })
              if (oneTap) void send([draftAnswer(next)])
            }}
            onWrite={(text) => setDrafts({ ...drafts, [index]: writeAnswer(drafts[index] ?? { chosen: [], written: '' }, text, Boolean(question.multiple)) })}
          />
        </View>
      ))}
      <Fold open={!oneTap || writing}>
        <View style={{ flexDirection: 'row', paddingTop: 12 }}>
          <CardAction primary label={busy ? 'Sending…' : valid && answers.every((given) => !given.length) ? 'Skip' : 'Send'} disabled={!valid || busy} onPress={() => void send(answers)} />
        </View>
      </Fold>
    </Card>
  )
}

function Choices({ question, draft, disabled, onPick, onWrite }: {
  question: RunQuestion
  draft: { chosen: string[]; written: string }
  disabled: boolean
  onPick: (label: string) => void
  onWrite: (text: string) => void
}) {
  const { theme, isDark } = useTheme()
  const choices = question.choices ?? []
  const surface = { minHeight: 50, marginTop: 7, borderRadius: 16, borderCurve: 'continuous' as const, backgroundColor: cardInset(isDark) }
  return (
    <View style={{ paddingTop: 5 }}>
      {choices.map((choice) => {
        const chosen = draft.chosen.includes(choice.label)
        return (
          <Faded key={choice.label} faded={disabled && !chosen}>
            <Press
              to={0.975}
              accessibilityRole={question.multiple ? 'checkbox' : 'radio'}
              accessibilityLabel={choice.label}
              accessibilityHint={choice.description}
              accessibilityState={{ checked: chosen, disabled }}
              disabled={disabled}
              onPress={() => onPick(choice.label)}
              style={{ ...surface, flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 14, paddingVertical: 8 }}
            >
              <View style={{ flex: 1 }}>
                <T style={{ color: theme.foreground, fontSize: 15.5, lineHeight: 21 }}>{choice.label}</T>
                {choice.description ? <T style={{ color: theme.muted, fontSize: 13.5, lineHeight: 18 }}>{choice.description}</T> : null}
              </View>
              {chosen ? <Image alt="" source="sf:checkmark" style={{ width: 16, height: 16 }} contentFit="contain" tintColor={theme.foreground as string} /> : null}
            </Press>
          </Faded>
        )
      })}
      {!choices.length || question.allowCustomAnswer ? (
        <TextInput
          accessibilityLabel={`Answer: ${question.prompt}`}
          editable={!disabled}
          multiline
          placeholder={choices.length ? 'Something else' : 'Your answer'}
          placeholderTextColor={theme.muted}
          value={draft.written}
          onChangeText={onWrite}
          style={{ ...surface, paddingHorizontal: 14, paddingTop: 15, paddingBottom: 14, color: theme.foreground, fontFamily: 'Geist', fontSize: 15.5 }}
        />
      ) : null}
    </View>
  )
}

function Faded({ faded, children }: { faded: boolean; children: React.ReactNode }) {
  const style = useAnimatedStyle(() => ({ opacity: withTiming(faded ? 0.35 : 1, { duration: 200 }) }))
  return <Animated.View style={style}>{children}</Animated.View>
}

/** Something an agent will only do if you agree. Everything it would do is on the card: nothing is approved unseen. */
export function ApprovalAsk({ ask, agent, onOpen, onDecide, onSettled }: {
  ask: Extract<Ask, { kind: 'approval' }>
  agent: AgentAvatarIdentity
  onOpen: () => void
  onDecide: (approved: boolean) => Promise<unknown>
  onSettled: (approved: boolean) => void
}) {
  const { theme, isDark } = useTheme()
  const { busy, error, answer } = useAnswer()
  const decide = async (approved: boolean) => {
    const ok = await answer(() => onDecide(approved), 'Could not send your answer. Try again.')
    if (ok) setTimeout(() => onSettled(approved), approved ? 240 : 0)
    return ok
  }
  const code = { color: theme.foreground, fontFamily: 'Menlo', fontSize: 13, lineHeight: 19 }
  return (
    <Card
      face={<AgentAvatar agent={agent} dark={isDark} foreground={theme.foreground} size={28} />}
      name={agent.name}
      at={ask.requestedAt}
      opens="Opens the thread"
      onOpen={onOpen}
      error={error}
    >
      <View style={{ gap: 12, paddingBottom: 14 }}>
        {ask.requests.map((request) => {
          const { title, code: command, program, details } = describeToolApproval(request.toolName, request.input)
          return (
            <View key={request.approvalId} style={{ gap: 10 }}>
              <Title>{`${title}?`}</Title>
              {command !== undefined || program || details.length ? (
                <View style={{ borderRadius: 16, borderCurve: 'continuous', padding: 14, gap: 8, backgroundColor: cardInset(isDark) }}>
                  {command !== undefined ? <T selectable style={code}>{command}</T> : null}
                  {program ? <T selectable style={code}>{program.source}</T> : null}
                  {details.map((detail) => (
                    <View key={detail.label} style={{ gap: 1 }}>
                      <T style={{ color: theme.muted, fontSize: 13 }}>{detail.label}</T>
                      <T selectable style={{ color: theme.foreground, fontSize: 15, lineHeight: 21 }}>{detail.value}</T>
                    </View>
                  ))}
                </View>
              ) : null}
            </View>
          )
        })}
      </View>
      <SlideButton
        label="Slide to approve"
        busyLabel="Approving…"
        accessibilityLabel="Yes, go ahead"
        hint={`${agent.name} does this right away`}
        disabled={busy}
        onConfirm={() => decide(true)}
      />
      <Decline label="No" disabled={busy} onPress={() => void decide(false)} />
    </Card>
  )
}

/** Work an agent suggests. Saying yes makes it a task, and starts it when an agent has it. */
export function ProposalCard({ item, agent, assignee, onOpen, onApprove, onDismiss }: {
  item: WorkItem
  agent?: WorkPerson
  assignee?: WorkPerson
  onOpen: () => void
  onApprove: () => Promise<unknown>
  /** Left out for someone who may not archive it. */
  onDismiss?: (reason: string) => void
}) {
  const { busy, error, answer } = useAnswer()
  const [declining, setDeclining] = useState(false)
  return (
    <Card
      face={<WorkAvatar person={agent} size={28} />}
      name={agent?.displayName ?? 'An agent'}
      at={item.createdAt}
      opens="Opens the task"
      onOpen={onOpen}
      title={item.title}
      error={error}
    >
      {item.proposal?.reason ? <Quiet>{item.proposal.reason}</Quiet> : null}
      {assignee?.type === 'agent' ? <Quiet>{`${assignee.displayName} starts when you approve.`}</Quiet> : null}
      <View style={{ paddingTop: 14 }}>
        <SlideButton
          label="Slide to approve"
          busyLabel="Approving…"
          accessibilityLabel="Approve proposal"
          hint="Moves this task to Todo for the assignee to start"
          disabled={busy}
          onConfirm={() => answer(onApprove, 'Could not approve this. Try again.')}
        />
      </View>
      {onDismiss ? <Decline label="Dismiss" disabled={busy} onPress={() => setDeclining(true)} /> : null}
      {onDismiss ? <DismissSheet visible={declining} onDismiss={onDismiss} onClose={() => setDeclining(false)} /> : null}
    </Card>
  )
}

/** Finished work you check. */
export function ReviewCard({ item, assignee, canComment, onOpen, onApprove, onChanges }: {
  item: WorkItem
  assignee?: WorkPerson
  /** Someone who only reviews can send it back, but not write on it. */
  canComment: boolean
  onOpen: () => void
  onApprove: () => void
  onChanges: (comment: string) => Promise<unknown>
}) {
  const { theme, isDark } = useTheme()
  const [asking, setAsking] = useState(false)
  const [comment, setComment] = useState('')
  const { busy, error, answer } = useAnswer()
  const send = () => void answer(() => onChanges(comment.trim()), 'Could not send it back. Try again.')
  return (
    <Card
      face={<WorkAvatar person={assignee} size={28} />}
      name={assignee ? `${assignee.displayName} finished this` : 'Ready for you to check'}
      at={item.updatedAt}
      opens="Opens the task"
      onOpen={onOpen}
      title={item.title}
      error={error}
    >
      {item.description ? <T numberOfLines={3} style={{ color: theme.muted, fontSize: 15, lineHeight: 21, paddingTop: 4 }}>{activityPreview(item.description)}</T> : null}
      <Fold open={asking}>
        <TextInput
          accessibilityLabel="What should change?"
          autoFocus
          multiline
          editable={!busy}
          maxLength={4_900}
          placeholder="What should change?"
          placeholderTextColor={theme.muted}
          value={comment}
          onChangeText={setComment}
          style={{ marginTop: 12, minHeight: 84, borderRadius: 16, borderCurve: 'continuous', paddingHorizontal: 14, paddingTop: 14, paddingBottom: 14, textAlignVertical: 'top', backgroundColor: cardInset(isDark), color: theme.foreground, fontFamily: 'Geist', fontSize: 15.5 }}
        />
      </Fold>
      <View style={{ flexDirection: 'row', gap: 8, paddingTop: 14 }}>
        {asking ? (
          <>
            <CardAction label="Cancel" disabled={busy} onPress={() => setAsking(false)} />
            <CardAction primary label={busy ? 'Sending…' : 'Send'} disabled={busy || !comment.trim()} onPress={send} />
          </>
        ) : (
          <>
            <CardAction label={canComment ? 'Ask for changes' : 'Send back'} disabled={busy} onPress={() => { if (canComment) setAsking(true); else send() }} />
            <CardAction primary label="Approve" disabled={busy} onPress={onApprove} />
          </>
        )}
      </View>
    </Card>
  )
}
