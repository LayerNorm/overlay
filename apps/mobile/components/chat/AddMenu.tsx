import React from 'react'
import { View } from 'react-native'
import { Button, Host, Image as Symbol, Menu } from '@expo/ui/swift-ui'
import { frame } from '@expo/ui/swift-ui/modifiers'
import { useTheme } from '../../hooks/useTheme'

/** The composer's + button: a system menu with the three ways to add something to a message. */
export function AddMenu({ size, disabled = false, onPhotos, onCamera, onFile, options }: {
  size: number
  disabled?: boolean
  onPhotos: () => void
  onCamera: () => void
  onFile: () => void
  /** What this conversation adds below them. */
  options?: React.ReactNode
}) {
  const { theme, isDark } = useTheme()
  return (
    <View accessibilityLabel="Add a photo or file" pointerEvents={disabled ? 'none' : 'auto'} style={{ width: size, height: size }}>
      {/* Without this, SwiftUI lifts the icon away from the keyboard and it slides out of its circle while typing. */}
      <Host style={{ width: size, height: size }} colorScheme={isDark ? 'dark' : 'light'} ignoreSafeArea="keyboard">
        <Menu label={<Symbol systemName="plus" size={19} color={theme.foreground as string} modifiers={[frame({ width: size, height: size })]} />}>
          <Button label="Photos" systemImage="photo.on.rectangle" onPress={onPhotos} />
          <Button label="Take a photo" systemImage="camera" onPress={onCamera} />
          <Button label="Files" systemImage="folder" onPress={onFile} />
          {options}
        </Menu>
      </Host>
    </View>
  )
}
