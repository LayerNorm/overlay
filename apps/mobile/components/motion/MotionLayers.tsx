import React from 'react'
import { StyleSheet } from 'react-native'
import { GestureHandlerRootView } from 'react-native-gesture-handler'
import { FinishedBanner } from './FinishedBanner'
import { FlightLayer } from './Flight'
import { HoldLayer } from './HoldMenu'
import { ToastLayer } from './Toast'

/** What is drawn over every page: a picture in the air, a held message, the last thing done, and a finished agent. */
export function MotionLayers({ children }: { children: React.ReactNode }) {
  return (
    <GestureHandlerRootView style={StyleSheet.absoluteFill}>
      {children}
      <FlightLayer />
      <ToastLayer />
      <FinishedBanner />
      <HoldLayer />
    </GestureHandlerRootView>
  )
}
