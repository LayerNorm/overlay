import React, { useEffect, useState } from 'react'
import {
  AccessibilityInfo,
  Animated,
  View,
  useWindowDimensions,
} from 'react-native'
import { Image } from 'expo-image'
import Svg, { Path } from 'react-native-svg'
import { Plus, WifiOff } from 'lucide-react-native'
import type { Theme } from '../../constants/theme'
import { BrandWordmark, OverlayMark } from './Brand'
import { Button, T } from './primitives'
import { CreatureField } from '../creatures/CreatureField'
import { PillButton } from '../creatures/PillButton'

export function BootScreen({ theme, animate = true }: { theme: Theme; animate?: boolean }) {
  const [brand] = useState(() => new Animated.Value(animate ? 0 : 1))
  const [tagline] = useState(() => new Animated.Value(animate ? 0 : 1))
  useEffect(() => {
    if (!animate) return
    let active = true
    let animation: Animated.CompositeAnimation | undefined
    void AccessibilityInfo.isReduceMotionEnabled().then((reduced) => {
      if (!active) return
      if (reduced) {
        brand.setValue(1)
        tagline.setValue(1)
        return
      }
      animation = Animated.parallel([
        Animated.timing(brand, { toValue: 1, duration: 900, useNativeDriver: true }),
        Animated.sequence([
          Animated.delay(900),
          Animated.timing(tagline, { toValue: 1, duration: 700, useNativeDriver: true }),
        ]),
      ])
      animation.start()
    })
    return () => {
      active = false
      animation?.stop()
    }
  }, [animate, brand, tagline])
  return (
    <View
      style={{
        flex: 1,
        backgroundColor: theme.background,
        justifyContent: 'center',
        alignItems: 'center',
        paddingBottom: 100,
        gap: 24,
      }}
    >
      <Animated.View style={{ opacity: brand }}>
        <BrandWordmark color={theme.foreground} size={40} />
      </Animated.View>
      <Animated.View style={{ opacity: tagline }}>
        <T style={{ color: theme.muted }}>Your AI Chief of Staff.</T>
      </Animated.View>
    </View>
  )
}

/** Two rows with the name between them (positions in fractions of the space above the words). */
const TEAM = [
  { shape: 'circle', color: '#14b8a6', size: 74, x: 0.06, y: 0.21 },
  { shape: 'droplet', color: '#ea580c', size: 58, x: 0.74, y: 0.18 },
  { shape: 'cloud', color: '#7c3aed', size: 64, x: 0.75, y: 0.74 },
  { shape: 'hexagon', color: '#db2777', size: 70, x: 0.08, y: 0.76 },
  { shape: 'squircle', color: '#f59e0b', size: 50, x: 0.45, y: 0.22 },
  { shape: 'blob', color: '#2563eb', size: 48, x: 0.46, y: 0.8 },
] as const

/** The wordmark is this many times wider than its size. */
const WORDMARK_ASPECT = 3.961

/** The first screen: what Overlay is in two lines, and three plain ways in. */
export function SignInScreen({ theme, busy, error, onSignIn }: {
  theme: Theme
  busy?: boolean
  error?: string | null
  onSignIn: (provider: 'AppleOAuth' | 'GoogleOAuth' | 'authkit') => void
}) {
  const { width } = useWindowDimensions()
  const [teamHeight, setTeamHeight] = useState(0)
  // A small iPhone, or an error under the words, leaves less room: the agents shrink so they never touch the name.
  const fit = Math.min(1, teamHeight / 400)
  const team = TEAM.map((spot) => ({ ...spot, size: spot.size * fit }))
  const mark = (icon: React.ReactNode, label: string, provider: 'AppleOAuth' | 'GoogleOAuth' | 'authkit', variant: 'primary' | 'secondary' | 'plain') => (
    <PillButton label={label} icon={icon} variant={variant} disabled={busy} onPress={() => onSignIn(provider)} />
  )
  return (
    <View style={{ flex: 1, backgroundColor: theme.background }}>
      <View style={{ flex: 1 }} onLayout={(event) => setTeamHeight(event.nativeEvent.layout.height)}>
        {teamHeight > 0 ? (
          <>
            <CreatureField spots={team} height={teamHeight} />
            <View
              accessible
              accessibilityRole="image"
              accessibilityLabel="Overlay"
              style={{ position: 'absolute', left: 0, right: 0, top: teamHeight * 0.35, bottom: teamHeight * 0.25, alignItems: 'center', justifyContent: 'center' }}
            >
              <BrandWordmark color={theme.foreground} size={Math.min(width * 0.76, 440, teamHeight) / WORDMARK_ASPECT} />
            </View>
          </>
        ) : null}
      </View>
      <View style={{ alignItems: 'center', gap: 12, paddingHorizontal: 24, paddingBottom: 56 }}>
        <T accessibilityRole="header" style={{ color: theme.foreground, fontSize: 34, lineHeight: 39, fontFamily: 'GeistSemibold', letterSpacing: -1.2, textAlign: 'center' }}>
          {'Meet the team\nthat never clocks out'}
        </T>
        <T style={{ color: theme.muted, fontSize: 17, lineHeight: 25, textAlign: 'center' }}>Ask for help the way you’d text a friend.</T>
      </View>
      <View style={{ width: '100%', maxWidth: 468, alignSelf: 'center', paddingHorizontal: 24, paddingBottom: 12, gap: 10 }}>
        {error ? (
          <T accessibilityRole="alert" style={{ color: theme.foreground, fontSize: 15, lineHeight: 21, textAlign: 'center' }}>{error}</T>
        ) : null}
        {mark(<Image alt="" source="sf:apple.logo" style={{ width: 19, height: 22 }} contentFit="contain" tintColor={theme.background as string} />, 'Continue with Apple', 'AppleOAuth', 'primary')}
        {mark(<GoogleMark />, 'Continue with Google', 'GoogleOAuth', 'secondary')}
        {mark(null, 'Use email instead', 'authkit', 'plain')}
      </View>
    </View>
  )
}

function GoogleMark() {
  return (
    <Svg width={19} height={19} viewBox="0 0 48 48">
      <Path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z" />
      <Path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z" />
      <Path fill="#FBBC05" d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z" />
      <Path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z" />
    </Svg>
  )
}

export function WorkspaceGate({
  theme,
  creating,
  onCreate,
  onSignOut,
  onAccount,
}: {
  theme: Theme
  creating?: boolean
  onCreate: () => void
  onSignOut: () => void
  onAccount?: () => void
}) {
  return (
    <View
      style={{
        flex: 1,
        backgroundColor: theme.background,
        justifyContent: 'center',
        padding: 28,
        gap: 24,
      }}
    >
      <OverlayMark size={36} color={theme.foreground} />
      <T style={{ color: theme.foreground, fontSize: 24, lineHeight: 30, letterSpacing: -0.7 }}>
        Create your{'\n'}workspace.
      </T>
      <T style={{ color: theme.muted, lineHeight: 25 }}>
        A shared space for your people and agents. If someone invited you, accept the invitation from your email.
      </T>
      <Button theme={theme} secondary icon={Plus} disabled={creating} onPress={onCreate}>
        {creating ? 'Creating workspace…' : 'Create workspace'}
      </Button>
      <Button theme={theme} onPress={onSignOut}>
        Use another account
      </Button>
      {onAccount ? <Button theme={theme} onPress={onAccount}>Account settings</Button> : null}
    </View>
  )
}

export function OfflineBanner({ theme }: { theme: Theme }) {
  return (
    <View
      accessibilityRole="alert"
      style={{
        backgroundColor: theme.surfaceSubtle,
        padding: 9,
        flexDirection: 'row',
        justifyContent: 'center',
        alignItems: 'center',
        gap: 8,
      }}
    >
      <WifiOff size={13} color={theme.muted} style={{ flexShrink: 0 }} />
      <T style={{ color: theme.muted, fontSize: 12, lineHeight: 16, flex: 1, flexShrink: 1 }}>
        Offline. Changes sync when you reconnect.
      </T>
    </View>
  )
}
