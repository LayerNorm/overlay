import React, { useState } from 'react'
import { Pressable, View } from 'react-native'
import { Image } from 'expo-image'
import Animated, { useReducedMotion } from 'react-native-reanimated'
import { useTheme } from '../../hooks/useTheme'
import { hapticSelect } from '../../lib/haptics'
import { LEAVE, RISE } from '../motion/transitions'
import { T } from '../shell/primitives'
import { GlassSurface } from '../ui/GlassSurface'
import type { EditorCommand, EditorState } from './editorPage'

const STYLES: ReadonlyArray<[label: string, command: EditorCommand, level: number]> = [
  ['Title', 'title', 1],
  ['Heading', 'heading', 2],
  ['Body', 'body', 0],
]

/** Above the keyboard: how the words look, lists, a photo, undo, and a way to put the keyboard away. */
export function NoteBar({ state, bottom, onCommand, onPhoto }: { state: EditorState; bottom: number; onCommand: (command: EditorCommand) => void; onPhoto: () => void }) {
  const { theme, isDark } = useTheme()
  const reduced = useReducedMotion()
  const [styles, setStyles] = useState(false)
  const surface = {
    height: 50, borderRadius: 25, borderCurve: 'continuous' as const, overflow: 'hidden' as const,
    backgroundColor: isDark ? 'rgba(44,44,50,0.72)' : 'rgba(255,255,255,0.72)',
  }
  const press = (run: () => void) => () => {
    hapticSelect()
    run()
  }
  const button = (label: string, icon: string, on: boolean, run: () => void, disabled = false) => (
    <Pressable
      key={label} accessibilityRole="button" accessibilityLabel={label} accessibilityState={{ selected: on, disabled }} disabled={disabled}
      onPress={press(run)} hitSlop={{ top: 5, bottom: 5 }}
      style={({ pressed }) => ({ flex: 1, height: 40, borderRadius: 20, alignItems: 'center', justifyContent: 'center', opacity: disabled ? 0.3 : 1, backgroundColor: pressed || on ? theme.border : 'transparent' })}
    >
      <Image alt="" source={`sf:${icon}`} style={{ width: 20, height: 20 }} contentFit="contain" tintColor={theme.foreground as string} />
    </Pressable>
  )
  const set = { flex: 1, flexDirection: 'row' as const, alignItems: 'center' as const, paddingHorizontal: 5 }
  return (
    <View pointerEvents="box-none" style={{ position: 'absolute', left: 10, right: 10, bottom, flexDirection: 'row', gap: 8 }}>
      <GlassSurface style={[surface, { flex: 1 }]}>
        {styles ? (
          <Animated.View key="styles" entering={reduced ? undefined : RISE} exiting={LEAVE} style={set}>
            {STYLES.map(([label, command, level]) => (
              <Pressable
                key={label} accessibilityRole="button" accessibilityState={{ selected: state.heading === level }}
                onPress={press(() => { onCommand(command); setStyles(false) })}
                style={({ pressed }) => ({ flex: 1, height: 40, borderRadius: 20, alignItems: 'center', justifyContent: 'center', backgroundColor: pressed || state.heading === level ? theme.border : 'transparent' })}
              >
                <T maxFontSizeMultiplier={1.3} style={{ color: theme.foreground, fontSize: level === 1 ? 18 : level === 2 ? 16 : 15, fontFamily: level ? 'GeistSemibold' : 'Geist' }}>{label}</T>
              </Pressable>
            ))}
          </Animated.View>
        ) : (
          <Animated.View key="main" entering={reduced ? undefined : RISE} exiting={LEAVE} style={set}>
            {button('Text style', 'textformat.size', state.heading > 0, () => setStyles(true))}
            {button('Bold', 'bold', state.bold, () => onCommand('bold'))}
            {button('Italic', 'italic', state.italic, () => onCommand('italic'))}
            {button('Bulleted list', 'list.bullet', state.bullets, () => onCommand('bullets'))}
            {button('Numbered list', 'list.number', state.numbers, () => onCommand('numbers'))}
            {button('Checklist', 'checklist', state.checks, () => onCommand('checks'))}
            {button('Add a photo', 'photo', false, onPhoto)}
            {button('Undo', 'arrow.uturn.backward', false, () => onCommand('undo'), !state.undo)}
          </Animated.View>
        )}
      </GlassSurface>
      <GlassSurface style={[surface, { width: 50, justifyContent: 'center' }]}>
        <Pressable accessibilityRole="button" accessibilityLabel="Hide keyboard" onPress={press(() => onCommand('hide'))} style={{ flex: 1, alignItems: 'center', justifyContent: 'center' }}>
          <Image alt="" source="sf:keyboard.chevron.compact.down" style={{ width: 22, height: 22 }} contentFit="contain" tintColor={theme.foreground as string} />
        </Pressable>
      </GlassSurface>
    </View>
  )
}
