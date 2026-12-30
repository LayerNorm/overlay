import { useCallback, useEffect, useRef, useState } from 'react'
import { Alert, Linking } from 'react-native'
import { useSharedValue } from 'react-native-reanimated'
import { RecordingPresets, requestRecordingPermissionsAsync, setAudioModeAsync, useAudioRecorder } from 'expo-audio'
import { transcribeAudio } from '../services/transcribeService'

/** A recording longer than this stops and is written out, so a forgotten microphone never stays on. */
const MAX_SECONDS = 300

const RECORDING = { ...RecordingPresets.HIGH_QUALITY, isMeteringEnabled: true }
/** Quieter than this is silence, in decibels. */
const SILENCE_DB = -48

/**
 * Speaking instead of typing: tap the microphone, talk, then tap the check mark and the words appear in the field.
 * `onPlans` opens the plans sheet, because writing down speech needs a paid plan.
 */
export function useDictation({ workspaceId, onText, onPlans }: {
  workspaceId: string | null
  onText: (text: string) => void
  onPlans: () => void
}) {
  const recorder = useAudioRecorder(RECORDING)
  /** How loud the voice is right now, from 0 to 1, for drawing it. */
  const level = useSharedValue(0)
  const [state, setState] = useState<'idle' | 'starting' | 'listening' | 'writing'>('idle')
  const [seconds, setSeconds] = useState(0)
  const phase = useRef(state)
  const move = useCallback((next: typeof state) => {
    phase.current = next
    setState(next)
  }, [])
  const release = useCallback(async () => {
    await setAudioModeAsync({ allowsRecording: false }).catch(() => undefined)
  }, [])
  const start = useCallback(async () => {
    if (phase.current !== 'idle') return
    move('starting')
    try {
      const permission = await requestRecordingPermissionsAsync()
      if (!permission.granted) {
        move('idle')
        Alert.alert('Microphone is off for Overlay', 'Turn it on in Settings to speak your message.', [
          { text: 'Not now', style: 'cancel' },
          { text: 'Open Settings', onPress: () => void Linking.openSettings() },
        ])
        return
      }
      await setAudioModeAsync({ allowsRecording: true, playsInSilentMode: true })
      await recorder.prepareToRecordAsync()
      recorder.record()
      setSeconds(0)
      move('listening')
    } catch {
      move('idle')
      void release()
      Alert.alert('Could not start listening', 'Check that no other app is using the microphone, then try again.')
    }
  }, [move, recorder, release])
  const cancel = useCallback(async () => {
    if (phase.current !== 'listening') return
    move('idle')
    await recorder.stop().catch(() => undefined)
    void release()
  }, [move, recorder, release])
  const finish = useCallback(async () => {
    if (phase.current !== 'listening') return
    move('writing')
    try {
      await recorder.stop()
      void release()
      if (!recorder.uri) throw new Error('No recording')
      const result = await transcribeAudio(recorder.uri, workspaceId ?? undefined)
      if (result.kind === 'text') {
        if (result.text) onText(result.text)
        else Alert.alert('I didn’t catch that', 'Try again, a little closer to the phone.')
      } else {
        Alert.alert('Speaking needs a plan', 'With a plan, Overlay writes down what you say. You can also use the microphone on your keyboard.', [
          { text: 'Not now', style: 'cancel' },
          { text: 'See plans', onPress: onPlans },
        ])
      }
    } catch {
      Alert.alert('Could not write that down', 'Try again in a moment, or type your message.')
    } finally {
      move('idle')
    }
  }, [move, onPlans, onText, recorder, release, workspaceId])
  useEffect(() => {
    if (state !== 'listening') return
    const started = Date.now()
    const timer = setInterval(() => {
      const passed = Math.floor((Date.now() - started) / 1000)
      setSeconds(passed)
      if (passed >= MAX_SECONDS) void finish()
    }, 250)
    const meter = setInterval(() => {
      const loudness = recorder.getStatus().metering ?? SILENCE_DB
      level.set(Math.max(0, Math.min(1, 1 - loudness / SILENCE_DB)))
    }, 60)
    return () => {
      clearInterval(timer)
      clearInterval(meter)
      level.set(0)
    }
  }, [finish, level, recorder, state])
  return { state, seconds, level, start, cancel, finish }
}

export type Dictation = ReturnType<typeof useDictation>
