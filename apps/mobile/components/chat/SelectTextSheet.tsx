import React from 'react'
import { TextInput } from 'react-native'
import { useTheme } from '../../hooks/useTheme'
import { NativePageSheet } from '../ui/NativePageSheet'

/** One message on its own page, where any part of it can be selected. */
export function SelectTextSheet({ text, onClose }: { text: string | null; onClose: () => void }) {
  const { theme } = useTheme()
  return (
    <NativePageSheet title="Select text" visible={text !== null} onClose={onClose}>
      {/* Selectable Text on iOS only copies all of it; a field that can't be edited selects any part. */}
      <TextInput
        accessibilityLabel="Message text"
        editable={false}
        multiline
        value={text ?? ''}
        style={{ flex: 1, paddingHorizontal: 22, paddingTop: 8, textAlignVertical: 'top', color: theme.foreground, fontSize: 17, lineHeight: 25, fontFamily: 'Geist' }}
      />
    </NativePageSheet>
  )
}
