import React from 'react'
import type { ViewProps } from 'react-native'
import { requireNativeView } from 'expo'
import { RNHostView } from '@expo/ui/swift-ui'

const Hosted = requireNativeView<ViewProps>('OverlayHosted')

/**
 * React Native content inside SwiftUI (`@expo/ui`). Always use this instead of `RNHostView`: views given to SwiftUI
 * directly come back broken when they are reused, as smeared cards or taps that do nothing (`modules/overlay-hosted`).
 */
export function HostedView({ fill = false, children }: {
  /** Take the space SwiftUI gives, instead of the size of the content. */
  fill?: boolean
  children: React.ReactNode
}) {
  return (
    <RNHostView matchContents={!fill}>
      <Hosted style={fill ? { flex: 1 } : { alignSelf: 'flex-start' }}>{children}</Hosted>
    </RNHostView>
  )
}
