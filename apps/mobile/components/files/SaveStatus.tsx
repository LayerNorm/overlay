import React, { useEffect, useState } from 'react'
import { View } from 'react-native'
import Animated, { FadeIn, FadeOut } from 'react-native-reanimated'
import { useTheme } from '../../hooks/useTheme'
import { errorText } from '../../lib/errorText'
import { Button, T } from '../shell/primitives'
import type { TextDraft } from './useTextDraft'

/** "Saving…" and "Saved", quietly, in the middle of the header. */
export function SaveState({ draft: { busy, savedAt } }: { draft: TextDraft }) {
  const { theme } = useTheme()
  const [hidden, setHidden] = useState(0)
  useEffect(() => {
    if (!savedAt || busy) return
    const timer = setTimeout(() => setHidden(savedAt), 1_600)
    return () => clearTimeout(timer)
  }, [savedAt, busy])
  const label = busy ? 'Saving…' : savedAt && hidden !== savedAt ? 'Saved' : ''
  return label ? (
    <Animated.Text key={label} entering={FadeIn.duration(200)} exiting={FadeOut.duration(300)} style={{ fontFamily: 'Geist', fontSize: 13, color: theme.muted }}>
      {label}
    </Animated.Text>
  ) : null
}

/** Why the page isn't saved, and what can be done about it. */
export function SaveProblem({ draft, thing }: { draft: TextDraft; thing: 'note' | 'sheet' | 'file' }) {
  const { theme } = useTheme()
  if (!draft.error) return null
  return (
    <View accessibilityLiveRegion="polite" style={{ marginHorizontal: 16, marginTop: 6, marginBottom: 8, padding: 14, gap: 12, borderRadius: 18, borderCurve: 'continuous', backgroundColor: theme.surfaceSubtle }}>
      <T accessibilityRole="alert" style={{ color: theme.foreground, fontSize: 15, lineHeight: 20 }}>
        {draft.conflict
          ? `This ${thing} was changed somewhere else while you were writing. Which version should stay?`
          : `Not saved. ${errorText(new Error(draft.error), 'What you wrote is still here.')}`}
      </T>
      <View style={{ flexDirection: 'row', gap: 8 }}>
        {draft.conflict ? (
          <>
            <Button secondary theme={theme} onPress={draft.keepMine}>Keep mine</Button>
            <Button secondary theme={theme} onPress={draft.useTheirs}>Use the other one</Button>
          </>
        ) : <Button secondary theme={theme} onPress={draft.retry}>Try again</Button>}
      </View>
    </View>
  )
}
