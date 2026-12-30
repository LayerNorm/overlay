import React, { useState } from 'react'
import { ActivityIndicator, KeyboardAvoidingView, ScrollView, TextInput, View } from 'react-native'
import { useHeaderHeight } from '@react-navigation/elements'
import { Stack, useLocalSearchParams, useRouter } from 'expo-router'
import { APP_TEMPLATES } from '../../../../src/shared/extension-apps/app-templates'
import { useMode } from '../../contexts/ModeContext'
import { useLiveResource } from '../../hooks/useLiveResource'
import { useLiveWorkspaceId } from '../../hooks/useExtensions'
import { useTheme } from '../../hooks/useTheme'
import { errorText } from '../../lib/errorText'
import { hapticNotify } from '../../lib/haptics'
import { api, type Id } from '../../services/convexClient'
import { createMiniApp, updateMiniApp, type MiniAppValues } from '../../services/miniAppsService'
import { NativeSegmented } from '../navigation/NativeSegmented'
import { T } from '../shell/primitives'
import { Field } from '../ui/Field'
import { Hint } from '../ui/Grouped'
import { MiniAppFrame } from './MiniAppFrame'

/** `/mini-app-edit?id=…` changes one; `?template=…` or nothing starts a new one. */
export function MiniAppEditorScreen() {
  const { id, template } = useLocalSearchParams<{ id?: string; template?: string }>()
  const { theme } = useTheme()
  const workspaceId = useLiveWorkspaceId()
  const live = useLiveResource(api.apps.appsBrowse.get, workspaceId && id ? { workspaceId, appId: id as Id<'apps'> } : null)
  if (id && !live.data) {
    return (
      <>
        <Stack.Screen options={{ title: 'Edit mini-app' }} />
        <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', padding: 32 }}>
          {live.error || live.data === null ? <T style={{ color: theme.muted, fontSize: 16, lineHeight: 22, textAlign: 'center' }}>This mini-app couldn’t be opened.</T> : <ActivityIndicator color={theme.muted as string} />}
        </View>
      </>
    )
  }
  const start = APP_TEMPLATES.find(item => item.id === template)
  return <Editor key={id ?? 'new'} id={id} savedAt={live.data?.updatedAt} start={live.data ?? start} />
}

/** The keyboard turns typed quotes and dashes into curly ones, which break code. Puts back what was typed. */
export function plainTyping(before: string, after: string): string {
  if (Math.abs(after.length - before.length) > 1) return after
  let at = 0
  while (at < after.length && after[at] === before[at]) at += 1
  const plain = { '“': '"', '”': '"', '‘': "'", '’': "'", '—': '--', '–': '--' }[after[at] ?? '']
  return plain ? after.slice(0, at) + plain + after.slice(at + 1) : after
}

function Editor({ id, savedAt, start }: { id?: string; savedAt?: number; start?: MiniAppValues }) {
  const { theme } = useTheme()
  const router = useRouter()
  const { mode } = useMode()
  const top = useHeaderHeight()
  // What this edit began from: a newer save somewhere else is refused, not overwritten.
  const [baseline] = useState(savedAt)
  const [values, setValues] = useState<MiniAppValues>({ name: start?.name ?? '', description: start?.description ?? '', html: start?.html ?? '' })
  const [view, setView] = useState<'edit' | 'try'>('edit')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const set = (key: keyof MiniAppValues) => (value: string) => setValues(current => ({ ...current, [key]: value }))
  const complete = Boolean(values.name.trim() && values.html.trim())
  const save = async () => {
    if (saving || !complete) return
    setSaving(true)
    setError(null)
    try {
      if (id) {
        await updateMiniApp(id, values, baseline ?? 0)
        router.back()
      } else {
        const created = await createMiniApp(values, mode)
        router.replace({ pathname: '/mini-app/[id]', params: { id: created } })
      }
      hapticNotify()
    } catch (reason) {
      setError(errorText(reason, 'Could not save this mini-app. Check your connection and try again.'))
      setView('edit')
    } finally {
      setSaving(false)
    }
  }
  const tabs = <NativeSegmented value={view} options={[{ value: 'edit', label: 'Edit' }, { value: 'try', label: 'Try it' }]} onChange={setView} />
  return (
    <>
      <Stack.Screen options={{ title: id ? 'Edit mini-app' : 'New mini-app' }} />
      <Stack.Toolbar placement="left">
        <Stack.Toolbar.Button icon="xmark" accessibilityLabel="Cancel" onPress={() => router.back()} />
      </Stack.Toolbar>
      <Stack.Toolbar placement="right">
        <Stack.Toolbar.Button icon="checkmark" variant="prominent" tintColor={theme.foreground as string} accessibilityLabel="Save mini-app" disabled={saving || !complete} onPress={() => void save()} />
      </Stack.Toolbar>
      <KeyboardAvoidingView behavior="padding" style={{ flex: 1, backgroundColor: theme.background }}>
        {view === 'try' ? (
          <View style={{ flex: 1, paddingTop: top + 8 }}>
            <View style={{ paddingHorizontal: 16, paddingBottom: 14 }}>{tabs}</View>
            {values.html.trim() ? <MiniAppFrame html={values.html} /> : <Hint>Add some HTML first.</Hint>}
          </View>
        ) : (
          <ScrollView keyboardDismissMode="interactive" keyboardShouldPersistTaps="handled" contentInsetAdjustmentBehavior="never" contentContainerStyle={{ paddingHorizontal: 16, paddingTop: top + 8, paddingBottom: 40, gap: 10 }}>
            <View style={{ paddingBottom: 4 }}>{tabs}</View>
            {error ? <T accessibilityRole="alert" style={{ color: theme.foreground, fontSize: 15, lineHeight: 21, paddingHorizontal: 16 }}>{error}</T> : null}
            <Field accessibilityLabel="Name" placeholder="Name" value={values.name} onChangeText={set('name')} maxLength={200} />
            <Field accessibilityLabel="What it does" placeholder="What it does" value={values.description} onChangeText={set('description')} maxLength={2000} />
            <TextInput
              accessibilityLabel="HTML"
              multiline
              placeholder="Paste HTML here"
              placeholderTextColor={theme.muted}
              value={values.html}
              onChangeText={html => setValues(current => ({ ...current, html: plainTyping(current.html, html) }))}
              autoCapitalize="none"
              autoCorrect={false}
              spellCheck={false}
              smartInsertDelete={false}
              textAlignVertical="top"
              scrollEnabled={false}
              style={{ minHeight: 280, padding: 16, borderRadius: 20, borderCurve: 'continuous', backgroundColor: theme.surfaceSubtle, color: theme.foreground, fontFamily: 'Menlo', fontSize: 13, lineHeight: 19 }}
            />
            <Hint>One HTML file, with its styles and scripts inside. It opens on a page of its own and can’t see your account.</Hint>
          </ScrollView>
        )}
      </KeyboardAvoidingView>
    </>
  )
}
