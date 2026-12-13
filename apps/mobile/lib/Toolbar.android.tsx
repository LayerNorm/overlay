import React from 'react'
import { View } from 'react-native'
import { Stack } from 'expo-router'
import { Button, Menu } from './android/controls'

// Register each side independently, leaving the route title and default back action intact.
export function Toolbar({ placement, children }: { placement: 'left' | 'right'; children: React.ReactNode }) {
  const render = () => <View style={{ flexDirection: 'row', alignItems: 'center' }}>{children}</View>
  return <Stack.Screen options={placement === 'left' ? { headerLeft: render } : { headerRight: render }} />
}
Toolbar.Button = Button
Toolbar.Menu = Menu
Toolbar.MenuAction = Button
Toolbar.View = React.Fragment
