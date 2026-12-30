import React from 'react'
import { Alert, Pressable, View } from 'react-native'
import { DARK_PRESETS, LIGHT_PRESETS } from '@overlay/app-core'
import { useAppSession } from '../../contexts/AppSessionContext'
import { useTheme } from '../../hooks/useTheme'
import { hapticSelect } from '../../lib/haptics'
import { T } from '../shell/primitives'

/** The color themes for the light or dark look on screen now, the same ones as on the web. */
export function ColorThemes() {
  const { theme, isDark } = useTheme()
  const { uiSettings, updateSettings } = useAppSession()
  const key = isDark ? 'darkThemePreset' : 'lightThemePreset'
  return (
    <View>
      <T accessibilityRole="header" style={{ color: theme.muted, fontSize: 14, lineHeight: 19, fontFamily: 'GeistMedium', paddingHorizontal: 16, paddingBottom: 8 }}>Colors</T>
      <View accessibilityRole="radiogroup" style={{ flexDirection: 'row', flexWrap: 'wrap', rowGap: 14, paddingVertical: 14, paddingHorizontal: 8, borderRadius: 20, borderCurve: 'continuous', backgroundColor: theme.surfaceSubtle }}>
        {(isDark ? DARK_PRESETS : LIGHT_PRESETS).map((preset) => {
          const on = preset.id === uiSettings[key]
          return (
            <Pressable
              key={preset.id}
              accessibilityRole="radio"
              accessibilityState={{ checked: on }}
              accessibilityLabel={preset.name}
              onPress={() => { if (!on) { hapticSelect(); void updateSettings({ [key]: preset.id }).catch(() => Alert.alert('Not saved', 'Try again in a moment.')) } }}
              style={{ width: '25%', alignItems: 'center', gap: 6 }}
            >
              <View style={{ width: 54, height: 54, borderRadius: 27, padding: 3, borderWidth: 2, borderColor: on ? theme.foreground : 'transparent' }}>
                <View style={{ flex: 1, borderRadius: 22, alignItems: 'center', justifyContent: 'center', backgroundColor: preset.previewColors.background, borderWidth: 1, borderColor: theme.border }}>
                  <View style={{ width: 16, height: 16, borderRadius: 8, backgroundColor: preset.previewColors.accent }} />
                </View>
              </View>
              <T numberOfLines={1} style={{ color: on ? theme.foreground : theme.muted, fontSize: 13, lineHeight: 17, paddingHorizontal: 2 }}>{preset.name}</T>
            </Pressable>
          )
        })}
      </View>
    </View>
  )
}
