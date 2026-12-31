import React, { useState } from 'react'
import { ActivityIndicator, Pressable, View } from 'react-native'
import Animated, { useReducedMotion } from 'react-native-reanimated'
import { useTheme } from '../../hooks/useTheme'
import { hapticSelect } from '../../lib/haptics'
import { DocumentMarkdown } from '../knowledge/DocumentMarkdown'
import { LEAVE, RISE } from '../motion/transitions'
import { T } from '../shell/primitives'
import { ChoiceSheet } from '../ui/ChoiceSheet'
import { GlassSurface } from '../ui/GlassSurface'
import type { NoteChanges } from './useNoteChanges'

/** At the bottom of a note: an agent is changing it, or has, and what it did can be kept or taken back. */
export function ChangesBar({ work, bottom }: { work: NoteChanges; bottom: number }) {
  const { theme, isDark } = useTheme()
  const reduced = useReducedMotion()
  const [listed, setListed] = useState(false)
  const count = work.changes.length
  const review = work.step === 'review'
  const action = (label: string, run: () => void, strong = false) => (
    <Pressable accessibilityRole="button" onPress={() => { hapticSelect(); run() }}
      style={({ pressed }) => ({ height: 40, borderRadius: 20, paddingHorizontal: 18, justifyContent: 'center', backgroundColor: strong ? theme.mainButton : theme.border, opacity: pressed ? 0.8 : 1 })}>
      <T maxFontSizeMultiplier={1.3} style={{ color: strong ? theme.mainButtonText : theme.foreground, fontSize: 15.5, fontFamily: 'GeistMedium' }}>{label}</T>
    </Pressable>
  )
  return (
    <>
      {work.step ? (
        <Animated.View entering={reduced ? undefined : RISE} exiting={LEAVE} pointerEvents="box-none" style={{ position: 'absolute', left: 12, right: 12, bottom }}>
          <GlassSurface style={{ minHeight: 56, borderRadius: 28, borderCurve: 'continuous', overflow: 'hidden', flexDirection: 'row', alignItems: 'center', gap: 8, paddingLeft: 20, paddingRight: 8, backgroundColor: isDark ? 'rgba(44,44,50,0.72)' : 'rgba(255,255,255,0.72)' }}>
            {review ? (
              <Pressable accessibilityRole="button" accessibilityHint="Shows each one" onPress={() => setListed(true)} style={{ flex: 1, minHeight: 44, justifyContent: 'center' }}>
                <T style={{ color: theme.foreground, fontSize: 16, textDecorationLine: 'underline' }}>{count === 1 ? '1 change' : `${count} changes`}</T>
              </Pressable>
            ) : (
              <View accessibilityLiveRegion="polite" style={{ flex: 1, flexDirection: 'row', alignItems: 'center', gap: 10 }}>
                <ActivityIndicator color={theme.muted as string} />
                <T style={{ color: theme.foreground, fontSize: 16 }}>Changing the note…</T>
              </View>
            )}
            {review ? action('Undo', () => work.undo()) : work.step === 'arriving' ? null : action('Stop', work.stop)}
            {review ? action('Keep', work.keep, true) : null}
          </GlassSurface>
        </Animated.View>
      ) : null}
      <ChoiceSheet visible={listed && review} title={count === 1 ? '1 change' : `${count} changes`} onClose={() => setListed(false)}>
        {work.changes.map((change) => (
          <View key={change.range.join('-')} style={{ padding: 16, gap: 10, borderRadius: 22, borderCurve: 'continuous', backgroundColor: theme.surfaceSubtle }}>
            {change.before ? (
              <View style={{ gap: 4 }}>
                <T style={{ color: theme.muted, fontSize: 13 }}>{change.after ? 'Before' : 'Removed'}</T>
                <View style={{ opacity: 0.55 }}><DocumentMarkdown theme={theme} text={change.before} /></View>
              </View>
            ) : null}
            {change.after ? (
              <View style={{ gap: 4 }}>
                <T style={{ color: theme.muted, fontSize: 13 }}>{change.before ? 'Now' : 'Added'}</T>
                <DocumentMarkdown theme={theme} text={change.after} />
              </View>
            ) : null}
            <View style={{ alignSelf: 'flex-start' }}>{action('Undo this one', () => work.undo(change))}</View>
          </View>
        ))}
      </ChoiceSheet>
    </>
  )
}
