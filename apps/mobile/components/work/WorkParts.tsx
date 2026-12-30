import React, { useEffect, useState } from 'react'
import { ScrollView, View } from 'react-native'
import Svg, { Circle, Path } from 'react-native-svg'
import type { WorkPerson, WorkStatus } from '@overlay/app-core'
import { parseWorkErrorReason, workErrorMessage } from '../../../../src/shared/work/errors'
import type { Theme } from '../../constants/theme'
import { useTheme } from '../../hooks/useTheme'
import { errorText } from '../../lib/errorText'
import { hapticSelect } from '../../lib/haptics'
import { createStore } from '../../lib/store'
import type { MobileWorkFilter } from '../../lib/work'
import { MemberAvatar } from '../identity/IdentityAvatar'
import { Press } from '../motion/Press'
import { AgentAvatar } from '../shell/AgentAvatar'
import { T } from '../shell/primitives'

/** Which list Work shows. A new task for someone else switches it, so you see where the task went. */
export const workFilter = createStore<MobileWorkFilter>('needs-you')

/** The time now, for "Today" and "5m ago". */
export function useWorkClock() {
  const [now, setNow] = useState(Date.now)
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 60000)
    return () => clearInterval(timer)
  }, [])
  return now
}

export function workError(reason: unknown, fallback: string) {
  const code = parseWorkErrorReason(reason)
  return code ? workErrorMessage(code) : errorText(reason, fallback)
}

export function WorkStatusIcon({ status, theme, size = 17 }: { status: WorkStatus; theme: Theme; size?: number }) {
  const color =
    status === 'proposed'
      ? '#5b9bc8'
      : status === 'review'
      ? '#a68abf'
      : status === 'progress'
        ? '#bc944c'
        : status === 'done'
          ? '#6b9476'
          : theme.muted
  return (
    <Svg width={size} height={size} viewBox="0 0 16 16">
      <Circle
        cx={8}
        cy={8}
        r={status === 'done' ? 7 : 6}
        fill={status === 'done' ? color : 'none'}
        stroke={color}
        strokeWidth={1.5}
        strokeDasharray={status === 'backlog' || status === 'proposed' ? '2.2 2.2' : undefined}
      />
      {status === 'proposed' ? <Circle cx={8} cy={8} r={2} fill={color} /> : null}
      {status === 'progress' ? <Path d="M8 4a4 4 0 0 1 0 8Z" fill={color} /> : null}
      {status === 'review' ? <Circle cx={8} cy={8} r={4} fill={color} /> : null}
      {status === 'done' ? (
        <Path
          d="m5 8.2 2 2 4-4.2"
          fill="none"
          stroke={theme.background}
          strokeWidth={1.6}
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      ) : null}
    </Svg>
  )
}

export function WorkAvatar({ person, size = 24, working = false, foreground }: {
  person?: WorkPerson | null
  size?: number
  /** The Overlay mark's color, on something other than the page. */
  foreground?: string
  /** An agent that is on it right now looks around. */
  working?: boolean
}) {
  const { theme, isDark } = useTheme()
  if (person?.type === 'agent')
    return <AgentAvatar agent={{ ...person, name: person.displayName }} dark={isDark} foreground={foreground ?? theme.foreground} size={size} working={working} />
  if (person) return <MemberAvatar name={person.displayName} photoUrl={person.photoUrl} size={size} />
  // Unassigned is a dashed circle, as on web.
  return (
    <View
      accessibilityLabel="Unassigned"
      style={{ width: size, height: size, borderRadius: size / 2, borderWidth: 1, borderStyle: 'dashed', borderColor: theme.muted }}
    />
  )
}

/** A row of choices that scrolls sideways, edge to edge inside a 16-point page. */
export function Chips({ children }: { children: React.ReactNode }) {
  return (
    <ScrollView
      horizontal
      accessibilityRole="radiogroup"
      showsHorizontalScrollIndicator={false}
      keyboardShouldPersistTaps="handled"
      style={{ marginHorizontal: -16, flexGrow: 0 }}
      contentContainerStyle={{ paddingHorizontal: 16, gap: 8 }}
    >
      {children}
    </ScrollView>
  )
}

export function Chip({ label, picture, chosen, onPress }: { label: string; picture?: React.ReactNode; chosen: boolean; onPress: () => void }) {
  const { theme, isDark } = useTheme()
  return (
    <Press
      accessibilityRole="radio"
      accessibilityLabel={label}
      accessibilityState={{ checked: chosen }}
      onPress={() => {
        hapticSelect()
        onPress()
      }}
      style={{
        height: 42, borderRadius: 21, flexDirection: 'row', alignItems: 'center', gap: 8, paddingLeft: picture ? 7 : 15, paddingRight: 15,
        backgroundColor: chosen ? (isDark ? '#4b4b54' : '#0a0a0a') : theme.surfaceSubtle,
      }}
    >
      {picture}
      <T numberOfLines={1} style={{ maxWidth: 200, color: chosen ? (isDark ? '#f5f5f5' : '#ffffff') : theme.foreground, fontSize: 15 }}>{label}</T>
    </Press>
  )
}
