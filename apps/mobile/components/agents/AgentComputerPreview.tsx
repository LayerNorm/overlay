import React, { useEffect, useRef, useState } from 'react'
import type { Dispatch, SetStateAction } from 'react'
import { ActivityIndicator, Alert, AppState, KeyboardAvoidingView, Modal, Pressable, TextInput, View } from 'react-native'
import { Image } from 'expo-image'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { WebView } from 'react-native-webview'
import { Monitor } from 'lucide-react-native'
import type { Computer } from '@overlay/workspace-contracts'
import type { Theme } from '../../constants/theme'
import { api, subscribeConvex } from '../../services/convexClient'
import { mobileOverlayAppClient } from '../../services/overlayClient'
import { useAuth } from '../../contexts/AuthContext'
import { useTheme } from '../../hooks/useTheme'
import { typeKeyScript } from '../../lib/cloudComputer'
import { errorText } from '../../lib/errorText'
import { AgentAvatar, type AgentAvatarIdentity } from '../shell/AgentAvatar'
import { PillButton } from '../creatures/PillButton'
import { Button, T } from '../shell/primitives'

type Stream = { url: string; origin: string; expiresAt: number | null }
type PreviewState = { status: 'loading' | 'failed' } | { status: 'ready'; stream: Stream }

function previewOrigin(value: string): string | null {
  try {
    const url = new URL(value)
    return url.protocol === 'https:' && !url.username && !url.password ? url.origin : null
  } catch {
    return null
  }
}

export function AgentComputerPanel({
  computer,
  theme,
  canManage,
  agent,
  onChange,
}: {
  computer: Computer
  /** Whose computer it is. */
  agent?: AgentAvatarIdentity
  theme: Theme
  canManage: boolean
  onChange: Dispatch<SetStateAction<Computer | null>>
}) {
  const [open, setOpen] = useState(false)
  const [pending, setPending] = useState<'start' | 'stop' | null>(null)
  const lock = useRef(false)
  const current = useRef(computer)
  const alive = useRef(false)
  const { id, workspaceId } = computer
  useEffect(() => {
    current.current = computer
  }, [computer])
  useEffect(() => {
    alive.current = true
    let stop: (() => void) | undefined
    try {
      stop = subscribeConvex(api.computers.browse.list, { workspaceId }, (rows) => {
        if (!alive.current) return
        const found = rows?.find((item) => item.id === id) ?? null
        onChange((old) =>
          old?.id === id && (!found || found.updatedAt >= old.updatedAt) ? found : old,
        )
      })
    } catch {
      // The initial editor snapshot remains usable while the live query reconnects.
    }
    return () => {
      alive.current = false
      stop?.()
    }
  }, [id, workspaceId, onChange])
  useEffect(() => {
    if (!open) return
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'background') setOpen(false)
    })
    return () => subscription.remove()
  }, [open])

  const ready = computer.status === 'ready'
  const canStop = ready && !computer.controlledByUserId
  const canStart = computer.status === 'stopped' || computer.status === 'error'

  async function changePower(action: 'start' | 'stop') {
    const snapshot = current.current
    if (!alive.current || lock.current || !canManage || snapshot.controlledByUserId) return
    if (
      action === 'stop'
        ? snapshot.status !== 'ready'
        : snapshot.status !== 'stopped' && snapshot.status !== 'error'
    )
      return
    if (action === 'stop') setOpen(false)
    lock.current = true
    setPending(action)
    try {
      const { computer: next } = await mobileOverlayAppClient.computers[action](workspaceId, id)
      if (next.id !== id || next.workspaceId !== workspaceId)
        throw new Error('Unexpected computer response')
      if (alive.current)
        onChange((old) => (old?.id === id && next.updatedAt >= old.updatedAt ? next : old))
    } catch {
      if (alive.current)
        Alert.alert('Computer update failed', 'Check the computer status before trying again.')
    } finally {
      lock.current = false
      if (alive.current) setPending(null)
    }
  }

  return (
    <View style={{ gap: 8 }}>
      <T style={{ color: theme.muted }}>
        {computer.status === 'ready'
          ? 'Computer ready'
          : computer.status === 'stopped'
            ? 'Computer stopped'
            : computer.status === 'provisioning'
              ? 'Preparing computer'
              : 'Computer unavailable'}
      </T>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
        {ready ? (
          <Button
            theme={theme}
            secondary
            icon={Monitor}
            disabled={pending !== null}
            onPress={() => setOpen(true)}
          >
            View computer
          </Button>
        ) : null}
        {canManage && canStart ? (
          <Button
            theme={theme}
            secondary
            disabled={pending !== null}
            onPress={() => void changePower('start')}
          >
            {pending === 'start' ? 'Starting…' : 'Start'}
          </Button>
        ) : null}
        {canManage && canStop ? (
          <Button
            theme={theme}
            disabled={pending !== null}
            onPress={() =>
              Alert.alert(
                'Stop computer?',
                'The agent’s desktop session will end. You can start the computer again later.',
                [
                  { text: 'Cancel', style: 'cancel' },
                  { text: 'Stop', style: 'destructive', onPress: () => void changePower('stop') },
                ],
              )
            }
          >
            {pending === 'stop' ? 'Stopping…' : 'Stop'}
          </Button>
        ) : null}
      </View>
      {open ? (
        <AgentComputerScreen computer={computer} agent={agent} onClose={() => setOpen(false)} />
      ) : null}
    </View>
  )
}

/**
 * A cloud computer's live screen over the whole app. It is only to look at until the person takes control; the agent
 * waits until it is handed back.
 */
export function AgentComputerScreen({ computer, agent, onClose }: { computer: Computer; agent?: AgentAvatarIdentity; onClose: () => void }) {
  const { theme, isDark } = useTheme()
  const { user } = useAuth()
  // Read outside the modal, where the insets are known.
  const insets = useSafeAreaInsets()
  const [busy, setBusy] = useState(false)
  const [typing, setTyping] = useState(false)
  const web = useRef<WebView | null>(null)
  const keys = useRef<TextInput | null>(null)
  const mine = Boolean(computer.controlledByUserId) && computer.controlledByUserId === user?.id
  const someone = Boolean(computer.controlledByUserId) && !mine
  const ready = computer.status === 'ready'
  const name = agent ? `${agent.name}’s computer` : computer.name ?? 'Cloud computer'
  const change = async (action: 'take' | 'release'): Promise<boolean> => {
    if (busy) return false
    setBusy(true)
    keys.current?.blur()
    try {
      await mobileOverlayAppClient.computers.control(computer.workspaceId, computer.id, action)
      return true
    } catch (reason) {
      Alert.alert(action === 'take' ? 'Could not take control' : 'Could not hand it back', errorText(reason, 'Try again in a moment.'))
      return false
    } finally {
      setBusy(false)
    }
  }
  const start = async () => {
    if (busy) return
    setBusy(true)
    try {
      await mobileOverlayAppClient.computers.start(computer.workspaceId, computer.id)
    } catch (reason) {
      Alert.alert('Could not start it', errorText(reason, 'Check your connection and try again.'))
    } finally {
      setBusy(false)
    }
  }
  const type = (key: string) => {
    const script = typeKeyScript(key)
    if (script) web.current?.injectJavaScript(script)
  }
  const close = () => {
    if (!mine || !agent) { onClose(); return }
    Alert.alert(`Hand back to ${agent.name}?`, `${agent.name} can’t use this computer until you do.`, [
      { text: 'Keep control', onPress: onClose },
      { text: 'Hand back', style: 'cancel', onPress: () => void change('release').then((done) => { if (done) onClose() }) },
    ])
  }
  const status = computer.status === 'provisioning' || (!ready && busy) ? 'Getting the computer ready.'
    : !ready ? 'The computer is off.'
    : mine ? (agent ? `You’re in control. ${agent.name} is waiting.` : 'You’re in control.')
      : someone ? 'Someone else is in control.'
        : agent ? `${agent.name} can use this now.` : 'You’re watching.'
  return (
    <Modal visible animationType="slide" onRequestClose={close}>
      <View style={{ flex: 1, backgroundColor: theme.background, paddingTop: insets.top, paddingBottom: insets.bottom }}>
        <KeyboardAvoidingView behavior="padding" style={{ flex: 1 }}>
          <View style={{ height: 60, paddingHorizontal: 16, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
            <RoundButton symbol="xmark" label="Close the screen" onPress={close} />
            <View style={{ flexShrink: 1, height: 44, borderRadius: 22, borderCurve: 'continuous', flexDirection: 'row', alignItems: 'center', gap: 8, paddingLeft: agent ? 8 : 18, paddingRight: 18, backgroundColor: theme.surfaceSubtle }}>
              {agent ? <AgentAvatar agent={agent} dark={isDark} foreground={theme.foreground} size={30} /> : null}
              <T accessibilityRole="header" numberOfLines={1} style={{ flexShrink: 1, color: theme.foreground, fontSize: 16, fontFamily: 'GeistSemibold' }}>{name}</T>
            </View>
            {mine ? <RoundButton symbol={typing ? 'keyboard.chevron.compact.down' : 'keyboard'} label={typing ? 'Hide the keyboard' : 'Show the keyboard'} onPress={() => { if (typing) keys.current?.blur(); else keys.current?.focus() }} />
              : <View style={{ width: 44 }} />}
          </View>
          <View style={{ flex: 1, justifyContent: 'center', paddingHorizontal: 8 }}>
            {ready ? (
              <View style={{ width: '100%', maxHeight: '100%', aspectRatio: 16 / 9, borderRadius: 10, borderCurve: 'continuous', overflow: 'hidden', backgroundColor: theme.surfaceSubtle }}>
                <ComputerStream key={computer.id} computer={computer} control={mine} web={web} />
              </View>
            ) : null}
          </View>
          {/* The phone's keyboard types into this, and each key goes to the computer. Nothing typed is kept. */}
          {mine ? (
            <TextInput ref={keys} value="" accessibilityElementsHidden importantForAccessibility="no" autoCorrect={false} autoCapitalize="none" autoComplete="off" spellCheck={false}
              submitBehavior="submit" keyboardAppearance={isDark ? 'dark' : 'light'}
              onFocus={() => setTyping(true)} onBlur={() => setTyping(false)}
              onKeyPress={(event) => { if (event.nativeEvent.key !== 'Enter') type(event.nativeEvent.key) }}
              onSubmitEditing={() => type('Enter')}
              style={{ position: 'absolute', width: 1, height: 1, opacity: 0 }} />
          ) : null}
          <View style={{ paddingHorizontal: 16, paddingTop: 12, paddingBottom: 8, gap: 12 }}>
            <T style={{ color: theme.muted, fontSize: 15, lineHeight: 21, textAlign: 'center' }}>{status}</T>
            {!ready ? (computer.status === 'provisioning' ? null : <PillButton label="Start it" busy={busy} onPress={() => void start()} />) : someone ? null : (
              <PillButton label={mine ? (agent ? `Hand back to ${agent.name}` : 'Give up control') : 'Take control'} busy={busy} onPress={() => void change(mine ? 'release' : 'take')} />
            )}
          </View>
        </KeyboardAvoidingView>
      </View>
    </Modal>
  )
}

function RoundButton({ symbol, label, onPress }: { symbol: string; label: string; onPress: () => void }) {
  const { theme } = useTheme()
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={label} onPress={onPress} hitSlop={4}
      style={({ pressed }) => ({ width: 44, height: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center', backgroundColor: pressed ? theme.border : theme.surfaceSubtle })}>
      <Image alt="" source={`sf:${symbol}`} style={{ width: 20, height: 18 }} contentFit="contain" tintColor={theme.foreground as string} />
    </Pressable>
  )
}

/** The stream itself. Its address is a secret: it is opened here and never logged or kept. */
function ComputerStream({ computer, control, web }: { computer: Computer; control: boolean; web: React.RefObject<WebView | null> }) {
  const { theme } = useTheme()
  const [state, setState] = useState<PreviewState>({ status: 'loading' })
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    const controller = new AbortController()
    void mobileOverlayAppClient.computers
      .openDesktop(computer.workspaceId, computer.id, 'webrtc', { signal: controller.signal })
      .then((ticket) => {
        if (controller.signal.aborted) return
        const origin = previewOrigin(ticket.url)
        if (!origin || (ticket.expiresAt !== null && !(ticket.expiresAt > Date.now()))) {
          setState({ status: 'failed' })
          return
        }
        setState({
          status: 'ready',
          stream: { url: ticket.url, origin, expiresAt: ticket.expiresAt },
        })
      })
      .catch(() => {
        if (!controller.signal.aborted) setState({ status: 'failed' })
      })
    return () => controller.abort()
  }, [computer.id, computer.workspaceId, attempt])

  const expiresAt = state.status === 'ready' ? state.stream.expiresAt : null
  useEffect(() => {
    if (expiresAt === null) return
    const timer = setTimeout(
      () => setState({ status: 'failed' }),
      Math.max(0, expiresAt - Date.now()),
    )
    return () => clearTimeout(timer)
  }, [expiresAt])

  return state.status === 'ready' ? (
  <View
    // Only to look at until the person takes control.
    pointerEvents={control ? 'auto' : 'none'}
    accessibilityElementsHidden={!control}
    importantForAccessibility={control ? 'auto' : 'no-hide-descendants'}
    style={{ flex: 1, backgroundColor: theme.surfaceSubtle }}
  >
    <WebView
      ref={web}
      incognito
      originWhitelist={['*']}
      source={{ uri: state.stream.url }}
      onShouldStartLoadWithRequest={(request) =>
        previewOrigin(request.url) === state.stream.origin
      }
      javaScriptCanOpenWindowsAutomatically={false}
      webviewDebuggingEnabled={false}
      setSupportMultipleWindows={false}
      mediaPlaybackRequiresUserAction={false}
      allowsInlineMediaPlayback
      mixedContentMode="never"
      allowFileAccess={false}
      onError={() => setState({ status: 'failed' })}
      onHttpError={() => setState({ status: 'failed' })}
      onContentProcessDidTerminate={() => setState({ status: 'failed' })}
    />
  </View>
) : (
  <View
    style={{ flex: 1, alignItems: 'center', justifyContent: 'center', gap: 12, padding: 24 }}
  >
    {state.status === 'loading' ? (
      <ActivityIndicator accessibilityLabel="Opening the screen" color={theme.muted} />
    ) : (
      <>
        <T accessibilityRole="alert" style={{ color: theme.foreground }}>
          Could not open the screen.
        </T>
        <Button
          theme={theme}
          secondary
          onPress={() => {
            setState({ status: 'loading' })
            setAttempt((value) => value + 1)
          }}
        >
          Try again
        </Button>
      </>
    )}
  </View>
)
}
