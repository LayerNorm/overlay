import React, { useState } from 'react'
import { ActivityIndicator, Alert, Pressable, Switch, View } from 'react-native'
import { useTheme } from '../../hooks/useTheme'
import { errorText } from '../../lib/errorText'
import { hapticNotify, hapticSelect } from '../../lib/haptics'
import { T } from '../shell/primitives'
import { useChange } from '../ui/SettingsPage'

function Words({ title, detail }: { title: string; detail?: string }) {
  const { theme } = useTheme()
  return (
    <>
      <T numberOfLines={1} style={{ color: theme.foreground, fontSize: 16.5, lineHeight: 22 }}>{title}</T>
      {detail ? <T numberOfLines={2} style={{ color: theme.muted, fontSize: 14, lineHeight: 19 }}>{detail}</T> : null}
    </>
  )
}

/** Something you have: a tap opens it, its switch turns it on or off. */
export function SwitchRow({ title, detail, on, disabled = false, onChange, onOpen }: { title: string; detail?: string; on: boolean; disabled?: boolean; onChange: (on: boolean) => Promise<unknown>; onOpen: () => void }) {
  const { theme, isDark } = useTheme()
  const { change, shown } = useChange()
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', paddingRight: 16 }}>
      <Pressable accessible accessibilityRole="button" accessibilityLabel={[title, detail].filter(Boolean).join(', ')} onPress={onOpen}
        style={({ pressed }) => ({ flex: 1, minWidth: 0, minHeight: 60, justifyContent: 'center', paddingLeft: 16, paddingRight: 12, paddingVertical: 10, opacity: pressed ? 0.6 : 1 })}>
        <Words title={title} detail={detail} />
      </Pressable>
      {/* A bare switch sits at the top of its row. */}
      <View><Switch accessibilityLabel={`${title} on`} disabled={disabled} value={shown('on', on)} onValueChange={value => { hapticSelect(); void change('on', value, () => onChange(value)) }} trackColor={{ true: isDark ? '#8E8E93' : (theme.foreground as string) }} /></View>
    </View>
  )
}

/** Something you can add in one tap. It joins the list above when it's done. */
export function AddRow({ title, detail, action, failed, onAdd }: { title: string; detail: string; action: string; failed: string; onAdd: () => Promise<unknown> }) {
  const { theme } = useTheme()
  const [busy, setBusy] = useState(false)
  const add = async () => {
    setBusy(true)
    try {
      await onAdd()
      hapticNotify()
    } catch (reason) {
      Alert.alert(failed, errorText(reason, 'Check your connection and try again.'))
    } finally {
      setBusy(false)
    }
  }
  return (
    <View style={{ minHeight: 60, flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 16, paddingVertical: 10 }}>
      <View style={{ flex: 1, minWidth: 0 }}><Words title={title} detail={detail} /></View>
      <Pressable accessibilityRole="button" accessibilityLabel={`${action} ${title}`} accessibilityState={{ busy, disabled: busy }} disabled={busy} hitSlop={6} onPress={() => void add()}
        style={({ pressed }) => ({ minWidth: 64, height: 36, borderRadius: 18, paddingHorizontal: 16, alignItems: 'center', justifyContent: 'center', backgroundColor: theme.surfaceMuted, opacity: pressed ? 0.6 : 1 })}>
        {busy ? <ActivityIndicator size="small" color={theme.muted as string} /> : <T style={{ color: theme.foreground, fontSize: 15, fontFamily: 'GeistMedium' }}>{action}</T>}
      </Pressable>
    </View>
  )
}
