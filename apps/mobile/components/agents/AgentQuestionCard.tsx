import React, { useRef, useState } from 'react'
import { ActivityIndicator, Pressable, StyleSheet, TextInput, View } from 'react-native'
import { Image } from 'expo-image'
import type { RunQuestion } from '@layernorm/overlay-agent-bridge-protocol/run-questions'
import type { Theme } from '../../constants/theme'
import { hapticSelect } from '../../lib/haptics'
import { decodeRunQuestions, formatRunAnswers } from '../../lib/agentThread'
import { T } from '../shell/primitives'
import { errorText } from '../../lib/errorText'

type Draft = { chosen: string[]; written: string }
const EMPTY: Draft = { chosen: [], written: '' }

/** What one question answers with: its picked choices, then the written answer. */
export function draftAnswer(draft: Draft | undefined): string[] {
  const written = draft?.written.trim()
  return [...(draft?.chosen ?? []), ...(written ? [written] : [])]
}

/** Picking a choice replaces a written answer unless several can apply, as on web. */
export function pickChoice(draft: Draft, label: string, multiple: boolean): Draft {
  if (!multiple) return { chosen: [label], written: '' }
  return { ...draft, chosen: draft.chosen.includes(label) ? draft.chosen.filter((value) => value !== label) : [...draft.chosen, label] }
}

export function writeAnswer(draft: Draft, text: string, multiple: boolean): Draft {
  return { chosen: multiple || !text.trim() ? draft.chosen : [], written: text }
}

/**
 * An agent's questions in a thread: the question as body text, its choices as
 * lettered rows, a Something else field when the agent allows its own
 * answer, and one Send button that stays disabled until every required question has an answer. The text sent
 * is the web's: `formatRunAnswers`.
 */
export function AgentQuestionCard({
  question: encoded,
  canAnswer,
  theme,
  onAnswer,
}: {
  question: string
  canAnswer: boolean
  theme: Theme
  onAnswer: (text: string) => Promise<unknown>
}) {
  const questions = decodeRunQuestions(encoded)
  const [drafts, setDrafts] = useState<Record<number, Draft>>({})
  const [state, setState] = useState<'idle' | 'busy' | 'sent'>('idle')
  const [error, setError] = useState('')
  const lock = useRef(false)
  const answers = questions.map((_, index) => draftAnswer(drafts[index]))
  const valid = questions.every((question, index) => question.optional || answers[index].length > 0)
  const skipping = valid && answers.every((answer) => !answer.length)
  const busy = state === 'busy'
  const dark = theme.preference === 'dark'
  const sendText = dark ? '#f5f5f5' : '#ffffff'

  async function submit() {
    if (lock.current || !valid || state === 'sent') return
    lock.current = true
    setState('busy')
    setError('')
    try {
      await onAnswer(formatRunAnswers(questions, answers).trim())
      setState('sent')
    } catch (reason) {
      setState('idle')
      setError(errorText(reason, 'Unable to send answer.'))
    } finally {
      lock.current = false
    }
  }

  if (state === 'sent') {
    return <T style={{ color: theme.muted, paddingLeft: 15, paddingVertical: 8, fontSize: 15 }}>Answer sent. Continuing…</T>
  }
  const update = (index: number, next: (draft: Draft) => Draft) =>
    setDrafts((old) => ({ ...old, [index]: next(old[index] ?? EMPTY) }))

  return (
    <View style={{ width: 326, maxWidth: '100%', padding: 15, gap: 16, borderRadius: 22, borderCurve: 'continuous', backgroundColor: theme.surfaceSubtle }}>
      {questions.map((question, index) => (
        <QuestionBlock
          key={index}
          question={question}
          draft={drafts[index] ?? EMPTY}
          canAnswer={canAnswer}
          disabled={busy}
          showOptional={questions.length > 1 && !!question.optional}
          theme={theme}
          onPick={(label) => {
            hapticSelect()
            update(index, (draft) => pickChoice(draft, label, !!question.multiple))
          }}
          onWrite={(text) => update(index, (draft) => writeAnswer(draft, text, !!question.multiple))}
          onSubmit={() => void submit()}
        />
      ))}
      {error ? (
        <T accessibilityRole="alert" style={{ color: theme.foreground, fontSize: 14 }}>
          {error}
        </T>
      ) : null}
      {canAnswer ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={skipping ? 'Skip' : 'Send answer'}
          accessibilityState={{ disabled: !valid || busy, busy }}
          disabled={!valid || busy}
          onPress={() => void submit()}
          style={({ pressed }) => ({
            height: 44,
            alignSelf: 'flex-start',
            minWidth: 88,
            paddingHorizontal: 20,
            borderRadius: 22,
            alignItems: 'center',
            justifyContent: 'center',
            backgroundColor: dark ? '#4b4b54' : '#0a0a0a',
            opacity: !valid ? 0.45 : pressed ? 0.75 : 1,
          })}
        >
          {busy ? (
            <ActivityIndicator color={sendText} />
          ) : (
            <T style={{ color: sendText, fontSize: 15.5, fontFamily: 'GeistMedium' }}>{skipping ? 'Skip' : 'Send'}</T>
          )}
        </Pressable>
      ) : (
        <T style={{ color: theme.muted, fontSize: 14 }}>Waiting for the person who started this run.</T>
      )}
    </View>
  )
}

function QuestionBlock({
  question,
  draft,
  canAnswer,
  disabled,
  showOptional,
  theme,
  onPick,
  onWrite,
  onSubmit,
}: {
  question: RunQuestion
  draft: Draft
  canAnswer: boolean
  disabled: boolean
  showOptional: boolean
  theme: Theme
  onPick: (label: string) => void
  onWrite: (text: string) => void
  onSubmit: () => void
}) {
  const choices = question.choices ?? []
  const writesOwn = !choices.length || !!question.allowCustomAnswer
  const multiple = !!question.multiple
  const hint = [multiple && choices.length ? 'Choose any that apply' : '', showOptional ? 'Optional' : ''].filter(Boolean).join(' · ')
  const dark = theme.preference === 'dark'
  const group = { borderRadius: 16, borderCurve: 'continuous' as const, overflow: 'hidden' as const, backgroundColor: dark ? '#2a2a2f' : '#ffffff' }
  const separator = { height: StyleSheet.hairlineWidth, backgroundColor: theme.border, marginLeft: 48 }
  return (
    <View style={{ gap: 10 }}>
      <View style={{ gap: 4 }}>
        <T style={{ color: theme.foreground, fontSize: 16, lineHeight: 22, fontFamily: 'GeistMedium' }}>{question.prompt}</T>
        {question.description ? <T style={{ color: theme.muted, fontSize: 14, lineHeight: 20 }}>{question.description}</T> : null}
        {hint && canAnswer ? <T style={{ color: theme.muted, fontSize: 13 }}>{hint}</T> : null}
      </View>
      {canAnswer && (choices.length || writesOwn) ? (
        <View style={group}>
          {choices.map((choice, index) => {
            const selected = draft.chosen.includes(choice.label)
            return (
              <React.Fragment key={choice.label}>
                {index ? <View style={separator} /> : null}
                <Pressable
                  accessibilityRole={multiple ? 'checkbox' : 'radio'}
                  accessibilityLabel={choice.label}
                  accessibilityHint={choice.description}
                  accessibilityState={{ checked: selected, disabled }}
                  disabled={disabled}
                  onPress={() => onPick(choice.label)}
                  style={({ pressed }) => ({
                    minHeight: 48,
                    flexDirection: 'row',
                    alignItems: 'center',
                    gap: 12,
                    paddingHorizontal: 12,
                    paddingVertical: 9,
                    backgroundColor: pressed ? theme.surfaceSubtle : 'transparent',
                  })}
                >
                  <View style={{ width: 24, height: 24, borderRadius: 7, alignItems: 'center', justifyContent: 'center', backgroundColor: selected ? (dark ? '#f5f5f5' : '#0a0a0a') : theme.surfaceSubtle }}>
                    {selected
                      ? <Image alt="" source="sf:checkmark" style={{ width: 12, height: 12 }} contentFit="contain" tintColor={dark ? '#0a0a0a' : '#ffffff'} />
                      : <T style={{ color: theme.muted, fontSize: 12.5, fontFamily: 'GeistMedium' }}>{String.fromCharCode(65 + index)}</T>}
                  </View>
                  <View style={{ flex: 1, gap: 2 }}>
                    <T style={{ color: theme.foreground, fontSize: 15.5, lineHeight: 20 }}>{choice.label}</T>
                    {choice.description ? <T style={{ color: theme.muted, fontSize: 13, lineHeight: 18 }}>{choice.description}</T> : null}
                  </View>
                </Pressable>
              </React.Fragment>
            )
          })}
          {writesOwn ? (
            <>
              {choices.length ? <View style={separator} /> : null}
              <View style={{ minHeight: 48, flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 12 }}>
                {choices.length ? (
                  <Image
                    alt=""
                    source="sf:pencil"
                    style={{ width: 24, height: 18 }}
                    contentFit="contain"
                    tintColor={(draft.written.trim() ? theme.foreground : theme.mutedLight) as string}
                  />
                ) : null}
                <TextInput
                  accessibilityLabel={`Answer: ${question.prompt}`}
                  editable={!disabled}
                  multiline={!choices.length}
                  placeholder={choices.length ? 'Something else' : 'Your answer'}
                  placeholderTextColor={theme.mutedLight}
                  value={draft.written}
                  onChangeText={onWrite}
                  returnKeyType={choices.length ? 'send' : 'default'}
                  onSubmitEditing={choices.length ? onSubmit : undefined}
                  style={{
                    flex: 1,
                    color: theme.foreground,
                    fontFamily: 'Geist',
                    fontSize: 16,
                    paddingVertical: 13,
                    minHeight: choices.length ? undefined : 88,
                    textAlignVertical: 'top',
                  }}
                />
              </View>
            </>
          ) : null}
        </View>
      ) : null}
    </View>
  )
}
