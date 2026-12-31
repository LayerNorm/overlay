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

export type NoteInsert = 'photo' | 'table' | 'math' | 'code' | 'divider'

const INSERTS: ReadonlyArray<[label: string, icon: string, insert: NoteInsert]> = [
  ['Photo', 'photo', 'photo'],
  ['Table', 'tablecells', 'table'],
  ['Equation', 'function', 'math'],
  ['Code', 'curlybraces', 'code'],
  ['Divider', 'minus', 'divider'],
]

/** Above the keyboard: things to add, how the words look, lists, undo, an agent's help, and a way to put the keyboard away. */
export function NoteBar({ state, bottom, onCommand, onInsert, onAsk }: {
  state: EditorState
  bottom: number
  onCommand: (command: EditorCommand) => void
  onInsert: (insert: NoteInsert) => void
  /** Missing while there is nothing to ask about yet. */
  onAsk?: () => void
}) {
  const { theme, isDark } = useTheme()
  const reduced = useReducedMotion()
  const [row, setRow] = useState<'main' | 'insert' | 'styles' | 'lists'>('main')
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
  /** From one of the short rows, back to the first one once something is picked. */
  const pick = (run: () => void) => () => {
    run()
    setRow('main')
  }
  const back = button('Back', 'chevron.left', false, () => setRow('main'))
  const set = { flex: 1, flexDirection: 'row' as const, alignItems: 'center' as const, paddingHorizontal: 5 }
  return (
    <View pointerEvents="box-none" style={{ position: 'absolute', left: 10, right: 10, bottom, flexDirection: 'row', gap: 8 }}>
      <GlassSurface style={[surface, { flex: 1 }]}>
        {row === 'insert' || row === 'lists' ? (
          <Animated.View key={row} entering={reduced ? undefined : RISE} exiting={LEAVE} style={set}>
            {back}
            {row === 'insert' ? INSERTS.map(([label, icon, insert]) => button(label, icon, false, pick(() => onInsert(insert)))) : [
              button('Bulleted list', 'list.bullet', state.bullets, pick(() => onCommand('bullets'))),
              button('Numbered list', 'list.number', state.numbers, pick(() => onCommand('numbers'))),
              button('Checklist', 'checklist', state.checks, pick(() => onCommand('checks'))),
              button('Quote', 'text.quote', state.quote, pick(() => onCommand('quote'))),
            ]}
          </Animated.View>
        ) : row === 'styles' ? (
          <Animated.View key="styles" entering={reduced ? undefined : RISE} exiting={LEAVE} style={set}>
            {back}
            {STYLES.map(([label, command, level]) => (
              <Pressable
                key={label} accessibilityRole="button" accessibilityState={{ selected: state.heading === level }}
                onPress={press(pick(() => onCommand(command)))}
                style={({ pressed }) => ({ flex: 1, height: 40, borderRadius: 20, alignItems: 'center', justifyContent: 'center', backgroundColor: pressed || state.heading === level ? theme.border : 'transparent' })}
              >
                <T maxFontSizeMultiplier={1.3} style={{ color: theme.foreground, fontSize: level === 1 ? 18 : level === 2 ? 16 : 15, fontFamily: level ? 'GeistSemibold' : 'Geist' }}>{label}</T>
              </Pressable>
            ))}
          </Animated.View>
        ) : (
          <Animated.View key="main" entering={reduced ? undefined : RISE} exiting={LEAVE} style={set}>
            {button('Insert', 'plus', false, () => setRow('insert'))}
            {button('Text style', 'textformat.size', state.heading > 0, () => setRow('styles'))}
            {button('Bold', 'bold', state.bold, () => onCommand('bold'))}
            {button('Italic', 'italic', state.italic, () => onCommand('italic'))}
            {button('Highlight', 'highlighter', state.highlight, () => onCommand('highlight'))}
            {button('Lists and quote', 'list.bullet', state.bullets || state.numbers || state.checks || state.quote, () => setRow('lists'))}
            {button('Undo', 'arrow.uturn.backward', false, () => onCommand('undo'), !state.undo)}
            {button('Ask for changes', 'wand.and.stars', false, () => onAsk?.(), !onAsk)}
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
