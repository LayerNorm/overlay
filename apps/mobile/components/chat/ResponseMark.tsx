import React from 'react'
import { View } from 'react-native'
import { OverlayMark } from '../shell/Brand'

export function ResponseMark({ color }: { color: string }) {
  return <View accessible accessibilityLabel="Response in progress" accessibilityRole="image" style={{ marginVertical: 16, width: 24, height: 24 }}><OverlayMark size={24} color={color} looking /></View>
}
