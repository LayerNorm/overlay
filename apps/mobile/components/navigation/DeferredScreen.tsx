import React, { useEffect, useState } from 'react'
import { View } from 'react-native'
import { useTheme } from '../../hooks/useTheme'

/**
 * Lets a heavy screen (chat, agent threads) open the moment it is tapped: the push starts on an empty page in the
 * app's background, and the screen itself is built on the next frame, while the slide-in runs. Building it first
 * held the navigation for a second or two, so a tap looked ignored and people tapped again.
 */
export function DeferredScreen({ children }: { children: React.ReactNode }) {
  const { theme } = useTheme()
  const [ready, setReady] = useState(false)
  useEffect(() => {
    const frame = requestAnimationFrame(() => setReady(true))
    return () => cancelAnimationFrame(frame)
  }, [])
  return ready ? <>{children}</> : <View style={{ flex: 1, backgroundColor: theme.background }} />
}
