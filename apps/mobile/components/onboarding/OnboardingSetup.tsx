import React, { useCallback, useEffect, useRef, useState } from 'react'
import { ActivityIndicator, KeyboardAvoidingView, Pressable, ScrollView, Text, TextInput, View } from 'react-native'
import Animated, { FadeIn, FadeInDown } from 'react-native-reanimated'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { Image } from 'expo-image'
import {
  ONBOARDING_INTRO_V4,
  ONBOARDING_INTRO_V5,
  onboardingChoices,
  type OnboardingSession,
  type OnboardingSessionResponse,
} from '@overlay/app-core/onboarding'
import type { WorkspaceBillingSummaryResponse } from '@overlay/workspace-contracts'
import { useTheme } from '../../hooks/useTheme'
import { hapticImpact } from '../../lib/haptics'
import { ONBOARDING_PLACEHOLDERS, onboardingAcceptsTyping, onboardingStepView, type TaskBillingView } from '../../lib/onboarding'
import {
  finishWithDraft,
  loadWorkspaceBilling,
  prepareFirstTask,
  requestOnboarding,
  requestWorkspaceBilling,
  startFirstTask,
} from '../../services/onboardingService'
import { OverlayMark } from '../shell/Brand'
import { useOpenPlans } from '../billing/AppStorePlans'
import { useFocusEffect } from 'expo-router'
import { errorText } from '../../lib/errorText'

/**
 * Setup on iPhone: Overlay asks the same questions as the web's guided conversation, one at a time, then helps
 * start a first task. Answers go to the server session, which also writes them into Overlay's thread. A workspace
 * without a plan subscribes through the App Store (the `/plans` sheet), never Stripe checkout.
 */
export function OnboardingSetup({
  initial,
  workspaceName,
  firstName,
  onFinished,
  onSkip,
}: {
  initial: OnboardingSession
  workspaceName: string
  firstName?: string
  onFinished: (session: OnboardingSession) => void
  onSkip: () => void
}): React.ReactElement {
  const { theme } = useTheme()
  const insets = useSafeAreaInsets()
  const [session, setSession] = useState(initial)
  const [input, setInput] = useState('')
  const [picked, setPicked] = useState<string[]>([])
  const [editingTask, setEditingTask] = useState(false)
  const [pendingAnswer, setPendingAnswer] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const working = useRef(false)
  const [error, setError] = useState<string | null>(null)
  const [billing, setBilling] = useState<WorkspaceBillingSummaryResponse | null>(null)
  const [billingNonce, setBillingNonce] = useState(0)
  const openPlans = useOpenPlans()
  // Coming back from the plans sheet reloads billing, so a new plan shows straight away.
  const plansOpened = useRef(false)
  useFocusEffect(useCallback(() => {
    if (!plansOpened.current) return
    plansOpened.current = false
    setBilling(null)
    setBillingNonce((value) => value + 1)
  }, []))
  const [requested, setRequested] = useState(false)

  const view = { ...session, taskDraft: editingTask ? undefined : session.taskDraft }
  const step = onboardingStepView(view, billing)
  const typing = onboardingAcceptsTyping(view)
  const hasDraft = Boolean(view.taskDraft)

  // The first task needs the workspace's billing to know whether it can start now.
  useEffect(() => {
    if (session.step !== 'task' || !hasDraft) return
    let active = true
    void loadWorkspaceBilling(session.workspaceId)
      .then((summary) => { if (active) setBilling(summary) })
      .catch(() => { if (active) setError('Workspace billing couldn’t be loaded. Your draft is saved.') })
    return () => { active = false }
  }, [session.step, session.workspaceId, hasDraft, billingNonce])

  const currentStep = useRef(initial.step)
  const apply = useCallback((next: OnboardingSessionResponse) => {
    if (next.completed && next.session) {
      onFinished(next.session)
      return
    }
    if (!next.session) return
    // A new question starts with an empty answer.
    if (next.session.step !== currentStep.current) {
      currentStep.current = next.session.step
      setPicked([])
      setInput('')
      setEditingTask(false)
    }
    setSession(next.session)
  }, [onFinished])

  const perform = async (operation: () => Promise<void>) => {
    if (working.current) return
    working.current = true
    setBusy(true)
    setError(null)
    try {
      await operation()
    } catch (reason) {
      setError(errorText(reason, 'Something went wrong. Your progress is saved. Try again.'))
      // A lost response or another device may already have moved setup on.
      try { apply(await requestOnboarding(session.workspaceId)) } catch { /* Keep the last saved state for a retry. */ }
    } finally {
      working.current = false
      setBusy(false)
      setPendingAnswer(null)
    }
  }

  const answer = (raw: string) => {
    const text = raw.trim()
    if (!text || working.current) return
    hapticImpact()
    if (session.step === 'task') {
      void perform(async () => {
        const next = await requestOnboarding(session.workspaceId, { action: 'draft_task', runId: session.runId, revision: session.revision, value: text })
        if (next.session?.taskDraft !== text && !next.completed) throw new Error('Your setup changed on another device. Review the saved draft and try again.')
        setEditingTask(false)
        setInput('')
        setBilling(null)
        apply(next)
      })
      return
    }
    setInput('')
    setPendingAnswer(text)
    void perform(async () => {
      try {
        apply(await requestOnboarding(session.workspaceId, { action: 'answer', runId: session.runId, revision: session.revision, value: text }))
      } catch (failure) {
        setInput(text)
        throw failure
      }
    })
  }
  const answerPicked = () => answer([...picked, input.trim()].filter(Boolean).join(', '))
  const advance = () => void perform(async () => {
    apply(await requestOnboarding(session.workspaceId, { action: 'advance', runId: session.runId, revision: session.revision }))
  })
  const startTask = () => void perform(async () => { apply(await startFirstTask(session, apply)) })
  const startLater = () => void perform(async () => { apply(await finishWithDraft(session, apply)) })
  const choosePlan = () => void perform(async () => {
    // Save the draft as a task first, so it is there whatever happens in the App Store.
    await prepareFirstTask(session, apply)
    plansOpened.current = true
    openPlans(session.workspaceId, workspaceName)
  })
  const askAdmin = () => void perform(async () => {
    await prepareFirstTask(session, apply)
    await requestWorkspaceBilling(session.workspaceId)
    setRequested(true)
  })
  const editTask = () => {
    setInput(session.taskDraft ?? '')
    setEditingTask(true)
  }

  const labels = onboardingChoices(session).map((choice) => choice.label)
  const choices = session.step === 'name' ? (firstName?.trim() ? [firstName.trim()] : []) : labels
  // The first question carries Overlay's greeting, as the first message does on the web.
  const greeting = session.revision === 1
    ? session.workspaceContext?.invited
      ? `Welcome to ${session.workspaceContext.workspaceName}.`
      : session.flowVersion === 5 ? ONBOARDING_INTRO_V5 : session.flowVersion === 4 ? ONBOARDING_INTRO_V4 : null
    : null

  return (
    <KeyboardAvoidingView behavior="padding" style={{ flex: 1, backgroundColor: theme.background }}>
      <View style={{ paddingTop: insets.top, flex: 1 }}>
        <View style={{ height: 52, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 20 }}>
          <Text style={{ fontFamily: 'GeistMedium', fontSize: 15, color: theme.muted }} numberOfLines={1}>{workspaceName}</Text>
          <Pressable accessibilityRole="button" accessibilityLabel="Skip setup" disabled={busy} onPress={onSkip} hitSlop={12}>
            <Text style={{ fontFamily: 'GeistMedium', fontSize: 16, color: theme.muted, opacity: busy ? 0.5 : 1 }}>Skip</Text>
          </Pressable>
        </View>

        <ScrollView
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode="interactive"
          contentContainerStyle={{ flexGrow: 1, paddingHorizontal: 20, paddingTop: 24, paddingBottom: 24, gap: 20 }}
        >
          <Animated.View key={`${session.step}:${session.revision}`} entering={FadeInDown.duration(320)} style={{ gap: 14 }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
              <OverlayMark size={30} color={theme.foreground} />
              <Text style={{ fontFamily: 'GeistSemibold', fontSize: 15, color: theme.foreground }}>Overlay</Text>
            </View>
            {greeting ? (
              <Text style={{ fontFamily: 'Geist', fontSize: 17, lineHeight: 24, color: theme.muted }}>{greeting}</Text>
            ) : null}
            <Text accessibilityRole="header" style={{ fontFamily: 'GeistMedium', fontSize: 24, lineHeight: 31, letterSpacing: -0.4, color: theme.foreground }}>
              {session.reply.message}
            </Text>
          </Animated.View>

          {pendingAnswer ? (
            <Animated.View entering={FadeIn.duration(200)} style={{ alignSelf: 'flex-end', maxWidth: '85%', borderRadius: 20, borderCurve: 'continuous', paddingHorizontal: 16, paddingVertical: 10, backgroundColor: theme.surfaceMuted }}>
              <Text style={{ fontFamily: 'Geist', fontSize: 16, lineHeight: 22, color: theme.foreground }}>{pendingAnswer}</Text>
            </Animated.View>
          ) : null}

          {busy && step.kind !== 'task' ? (
            <ActivityIndicator color={theme.muted as string} style={{ alignSelf: 'flex-start' }} />
          ) : step.kind === 'question' ? (
            <View style={{ gap: 16 }}>
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
                {choices.map((label) => (
                  <Chip
                    key={label}
                    label={label}
                    selected={picked.includes(label)}
                    onPress={() => step.multiple
                      ? setPicked((current) => current.includes(label) ? current.filter((item) => item !== label) : [...current, label])
                      : answer(label)}
                  />
                ))}
              </View>
              {step.multiple ? <SetupButton label="Continue" disabled={!picked.length && !input.trim()} onPress={answerPicked} /> : null}
            </View>
          ) : step.kind === 'continue' ? (
            <View style={{ gap: 12 }}>
              {session.step === 'tour' ? null : <Text style={{ fontFamily: 'Geist', fontSize: 15, lineHeight: 21, color: theme.muted }}>
                You can set this up any time from Overlay on the web or your Mac.
              </Text>}
              <SetupButton label="Continue" onPress={advance} />
            </View>
          ) : step.kind === 'task' ? (
            step.billing === 'draft' ? (
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
                {labels.map((label) => <Chip key={label} label={label} disabled={busy} onPress={() => answer(label)} />)}
              </View>
            ) : (
              <TaskControls
                title={view.taskDraft ?? ''}
                billing={step.billing}
                busy={busy}
                requested={requested}
                contact={session.workspaceContext?.billingContactName ?? null}
                onStart={startTask}
                onChoosePlan={choosePlan}
                onCheck={() => setBillingNonce((value) => value + 1)}
                onAskAdmin={askAdmin}
                onStartLater={startLater}
                onEdit={editTask}
              />
            )
          ) : null}

          {error && !busy ? (
            <Text accessibilityRole="alert" style={{ fontFamily: 'Geist', fontSize: 14, lineHeight: 20, color: '#dc2626' }}>{error}</Text>
          ) : null}
        </ScrollView>

        {typing ? (
          <Composer
            value={input}
            placeholder={ONBOARDING_PLACEHOLDERS[session.step] ?? 'Type your answer'}
            disabled={busy}
            bottomInset={insets.bottom}
            onChange={(value) => setInput(value.slice(0, 3000))}
            onSubmit={() => (step.kind === 'question' && step.multiple ? answerPicked() : answer(input))}
          />
        ) : (
          <View style={{ height: insets.bottom + 8 }} />
        )}
      </View>
    </KeyboardAvoidingView>
  )
}

function TaskControls({
  title,
  billing,
  busy,
  requested,
  contact,
  onStart,
  onChoosePlan,
  onCheck,
  onAskAdmin,
  onStartLater,
  onEdit,
}: {
  title: string
  billing: Exclude<TaskBillingView, 'draft'>
  busy: boolean
  requested: boolean
  contact: string | null
  onStart: () => void
  onChoosePlan: () => void
  onCheck: () => void
  onAskAdmin: () => void
  onStartLater: () => void
  onEdit: () => void
}) {
  const { theme } = useTheme()
  const note = {
    loading: null,
    ready: null,
    choose_plan: 'Choose a plan to run your task. Your draft is saved either way.',
    pending: 'Your payment is still being confirmed. Your task won’t start on its own.',
    recovery: 'This workspace is out of credit. Add a plan to run your task, or start it later.',
    ask_admin: requested
      ? `${contact ?? 'An admin'} has been asked. Your draft is saved and starts when you choose.`
      : 'Only an owner or admin can choose a plan for this workspace. Your draft is saved.',
  }[billing]
  return (
    <View style={{ gap: 16 }}>
      <View style={{ borderRadius: 18, borderCurve: 'continuous', padding: 16, gap: 6, backgroundColor: theme.surfaceSubtle }}>
        <Text style={{ fontFamily: 'GeistMedium', fontSize: 13, color: theme.muted }}>First task</Text>
        <Text style={{ fontFamily: 'GeistMedium', fontSize: 17, lineHeight: 23, color: theme.foreground }}>{title}</Text>
      </View>
      {note ? <Text style={{ fontFamily: 'Geist', fontSize: 15, lineHeight: 21, color: theme.muted }}>{note}</Text> : null}
      {billing === 'loading' ? <ActivityIndicator color={theme.muted as string} style={{ alignSelf: 'flex-start' }} /> : (
        <View style={{ gap: 8 }}>
          {billing === 'ready' ? <SetupButton label="Start my task" busy={busy} onPress={onStart} /> : null}
          {billing === 'choose_plan' || billing === 'recovery' ? <SetupButton label="Choose a plan" busy={busy} onPress={onChoosePlan} /> : null}
          {billing === 'pending' ? <SetupButton label="Check again" busy={busy} onPress={onCheck} /> : null}
          {billing === 'ask_admin' ? (
            <SetupButton
              label={requested ? 'Request sent' : contact ? `Ask ${contact} to subscribe` : 'Ask an admin to subscribe'}
              busy={busy}
              disabled={requested}
              onPress={onAskAdmin}
            />
          ) : null}
          {billing !== 'ready' ? <SetupButton label={billing === 'ask_admin' ? 'Finish setup' : 'Start later'} variant="secondary" disabled={busy} onPress={onStartLater} /> : null}
          <SetupButton label="Edit task" variant="plain" disabled={busy} onPress={onEdit} />
        </View>
      )}
    </View>
  )
}

function Chip({ label, selected = false, disabled = false, onPress }: { label: string; selected?: boolean; disabled?: boolean; onPress: () => void }) {
  const { theme } = useTheme()
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ selected, disabled }}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => ({
        minHeight: 40,
        borderRadius: 20,
        borderCurve: 'continuous',
        paddingHorizontal: 16,
        flexDirection: 'row',
        alignItems: 'center',
        gap: 6,
        borderWidth: 1,
        borderColor: selected ? theme.muted : theme.border,
        backgroundColor: selected || pressed ? theme.surfaceMuted : theme.surfaceSubtle,
        opacity: disabled ? 0.5 : 1,
      })}
    >
      <Text style={{ fontFamily: 'GeistMedium', fontSize: 15, color: theme.foreground }}>{label}</Text>
      {selected ? <Image source="sf:checkmark" style={{ width: 12, height: 12 }} tintColor={theme.foreground as string} /> : null}
    </Pressable>
  )
}

/** Capsule button: light on dark gray in dark mode, never a full-white button. */
function SetupButton({
  label,
  onPress,
  variant = 'primary',
  disabled = false,
  busy = false,
}: {
  label: string
  onPress: () => void
  variant?: 'primary' | 'secondary' | 'plain'
  disabled?: boolean
  busy?: boolean
}) {
  const { theme, isDark } = useTheme()
  const inactive = disabled || busy
  const background = variant === 'primary'
    ? isDark ? theme.surfaceMuted : theme.foreground
    : variant === 'secondary' ? theme.surfaceSubtle : 'transparent'
  const color = variant === 'primary' ? (isDark ? theme.foreground : theme.background) : variant === 'plain' ? theme.muted : theme.foreground
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled: inactive, busy }}
      disabled={inactive}
      onPress={() => {
        hapticImpact()
        onPress()
      }}
      style={({ pressed }) => ({
        height: 50,
        borderRadius: 25,
        borderCurve: 'continuous',
        alignItems: 'center',
        justifyContent: 'center',
        backgroundColor: background,
        opacity: disabled ? 0.4 : pressed ? 0.82 : 1,
      })}
    >
      {busy ? <ActivityIndicator color={color as string} /> : (
        <Text style={{ fontFamily: 'GeistSemibold', fontSize: 16, color }}>{label}</Text>
      )}
    </Pressable>
  )
}

function Composer({
  value,
  placeholder,
  disabled,
  bottomInset,
  onChange,
  onSubmit,
}: {
  value: string
  placeholder: string
  disabled: boolean
  bottomInset: number
  onChange: (value: string) => void
  onSubmit: () => void
}) {
  const { theme, isDark } = useTheme()
  const canSend = !disabled && value.trim().length > 0
  return (
    <View style={{ paddingHorizontal: 16, paddingTop: 8, paddingBottom: Math.max(bottomInset, 12) }}>
      <View
        style={{
          minHeight: 52,
          borderRadius: 26,
          borderCurve: 'continuous',
          borderWidth: 0.5,
          borderColor: theme.border,
          backgroundColor: theme.surfaceSubtle,
          flexDirection: 'row',
          alignItems: 'flex-end',
          paddingLeft: 18,
          paddingRight: 6,
          paddingVertical: 6,
          gap: 8,
        }}
      >
        <TextInput
          value={value}
          onChangeText={onChange}
          placeholder={placeholder}
          placeholderTextColor={theme.mutedLight as string}
          editable={!disabled}
          multiline
          maxLength={3000}
          submitBehavior="submit"
          returnKeyType="send"
          onSubmitEditing={() => { if (canSend) onSubmit() }}
          style={{ flex: 1, maxHeight: 120, paddingVertical: 9, fontFamily: 'Geist', fontSize: 16, color: theme.foreground }}
        />
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Send"
          disabled={!canSend}
          onPress={onSubmit}
          style={{
            width: 40,
            height: 40,
            borderRadius: 20,
            alignItems: 'center',
            justifyContent: 'center',
            backgroundColor: isDark ? theme.surfaceMuted : theme.foreground,
            opacity: canSend ? 1 : 0.35,
          }}
        >
          <Image source="sf:arrow.up" style={{ width: 15, height: 15 }} tintColor={(isDark ? theme.foreground : theme.background) as string} />
        </Pressable>
      </View>
    </View>
  )
}
