import React, { useEffect, useState } from 'react'
import { View } from 'react-native'
import { useTheme } from '../../hooks/useTheme'

/**
 * Lets a heavy screen (chat, agent threads) open the moment it is tapped: the push starts on an empty page in the
 * app's background, and the screen itself is built on the next frame, while the slide-in runs. Building it first
 * held the navigation for a second or two, so a tap looked ignored and people tapped again.
 */
export function DeferredScreen({ opening, children }: { /** Shown until then, such as the conversation's name. */ opening?: React.ReactNode; children: React.ReactNode }) {
  const { theme } = useTheme()
  const [ready, setReady] = useState(false)
  useEffect(() => {
    // The second frame lets the header report where its picture goes, so the one from the list can fly there.
    let frame = requestAnimationFrame(() => { frame = requestAnimationFrame(() => setReady(true)) })
    return () => cancelAnimationFrame(frame)
  }, [])
  return ready ? <>{children}</> : <View style={{ flex: 1, backgroundColor: theme.background }}>{opening}</View>
}
