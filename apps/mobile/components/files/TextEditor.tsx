import React, { useEffect, useState } from 'react'
import { NotificationFeedbackType } from 'expo-haptics'
import { KeyboardAvoidingView, TextInput, View } from 'react-native'
import { Stack } from 'expo-router'
import { useHeaderHeight } from '@react-navigation/elements'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { useTheme } from '../../hooks/useTheme'
import { hapticNotify } from '../../lib/haptics'
import { T } from '../shell/primitives'
import { SaveProblem, SaveState } from './SaveStatus'
import { useTextDraft, type SaveText } from './useTextDraft'
import { ZoomDismissal } from './ZoomDismissal'

/** A text, Markdown or web file as the text it is, which saves itself while it is written. */
export function TextEditor({ name, text, updatedAt, onSave, onDone }: {
  name: string; text: string; updatedAt: number; onSave: SaveText; onDone: () => void
}) {
  const { theme } = useTheme()
  const draft = useTextDraft({ title: name, saved: text, updatedAt }, onSave)
  // Done waits for the save. What could not be saved stays on the page, with why.
  const [finishing, setFinishing] = useState(false)
  if (finishing && draft.error) setFinishing(false)
  const finished = finishing && !draft.busy && !draft.error
  useEffect(() => { if (finished) onDone() }, [finished, onDone])
  const finish = () => {
    if (draft.conflict) return hapticNotify(NotificationFeedbackType.Error)
    if (draft.error) draft.retry()
    setFinishing(true)
  }
  const header = useHeaderHeight()
  const { bottom } = useSafeAreaInsets()
  const prose = /\.(txt|md|markdown)$/i.test(name)
  return (
    <>
      <Stack.Screen
        options={{
          fullScreenGestureEnabled: false,
          headerTitle: () => (
            <View style={{ alignItems: 'center', maxWidth: 200 }}>
              <T accessibilityRole="header" numberOfLines={1} style={{ color: theme.foreground, fontFamily: 'GeistSemibold', fontSize: 17 }}>{name}</T>
              <SaveState draft={draft} />
            </View>
          ),
        }}
      />
      <Stack.Toolbar placement="right">
        <Stack.Toolbar.Button onPress={finish}>Done</Stack.Toolbar.Button>
      </Stack.Toolbar>
      {/* Dragging down must select or scroll, not close the page. */}
      <ZoomDismissal blocked />
      <KeyboardAvoidingView behavior="padding" style={{ flex: 1, paddingTop: header, backgroundColor: theme.background }}>
        <SaveProblem draft={draft} thing="file" />
        <TextInput
          accessibilityLabel="File text" value={draft.body.text} onChangeText={(value) => draft.setBody({ text: value })} multiline autoFocus
          autoCorrect={prose} spellCheck={prose} autoCapitalize={prose ? 'sentences' : 'none'} smartInsertDelete={false}
          selectionColor={theme.foreground as string} placeholder="Nothing here yet" placeholderTextColor={theme.mutedLight as string} textAlignVertical="top"
          style={{ flex: 1, paddingHorizontal: 20, paddingTop: 8, paddingBottom: Math.max(24, bottom), color: theme.foreground, ...(prose ? { fontFamily: 'Geist', fontSize: 17, lineHeight: 26 } : { fontFamily: 'Menlo', fontSize: 14, lineHeight: 21 }) }}
        />
      </KeyboardAvoidingView>
    </>
  )
}
