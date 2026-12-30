import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { Animated as NativeAnimated, View, useWindowDimensions } from 'react-native'
import { useNavigation } from 'expo-router'
import { useHeaderHeight } from '@react-navigation/elements'
import { useReducedMotion } from 'react-native-reanimated'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { useTransitionProgress } from 'react-native-screens'
import { createStore } from '../../lib/store'

/**
 * The picture of who you are talking to travels between its row and the top of the conversation. It moves with iOS's own
 * page transition, so it follows the finger on a back swipe and turns around with it.
 */
type Place = { x: number; y: number; size: number }
type Flight = {
  id: string
  picture: Picture
  from: Place
  to?: Place
  /** 0 at the row and 1 at the header. */
  at?: NativeAnimated.AnimatedInterpolation<number> | NativeAnimated.AnimatedAddition<number>
}
/** What a conversation can show at once, before it has loaded. */
type Picture = React.ReactElement<{ size?: number }>
export type FlightTitle = { title: string; subtitle?: string; picture?: Picture }

const flight = createStore<Flight | null>(null)
/** Where each row is now, which may have changed while the conversation was open. */
const rows = new Map<string, { measure: () => Promise<Place | null>; title: FlightTitle & { picture: Picture } }>()
/** The headers seen lately, so a conversation opens with its name in place. */
const titles = new Map<string, FlightTitle>()

export const flightTitle = (id: string): FlightTitle | undefined => titles.get(id)
/** For a page that changes to another conversation in place, so its name never goes blank. */
export const keepTitle = (id: string, title: FlightTitle) => void titles.set(id, title)

const measureView = (view: View | null, size: number) => new Promise<Place | null>((resolve) => {
  if (!view) return resolve(null)
  view.measureInWindow((x, y, width) => resolve(width > 0 && Number.isFinite(y) ? { x, y, size } : null))
})

/** Around the picture in a row. `id` is the conversation the row opens. */
export function FlightRow({ id, size, title, children }: { id?: string; size: number; title: FlightTitle & { picture: Picture }; children: React.ReactNode }) {
  const view = useRef<View>(null)
  const away = flight.use((value) => Boolean(id) && value?.id === id)
  useEffect(() => {
    if (!id) return
    const entry = { measure: () => measureView(view.current, size), title }
    rows.set(id, entry)
    return () => { if (rows.get(id) === entry) rows.delete(id) }
  }, [id, size, title])
  return <View ref={view} collapsable={false} style={{ opacity: away ? 0 : 1 }}>{children}</View>
}

/** Call as a row opens its conversation, just before going there. A page without a picture at its top only gets the name. */
export async function takeOff(id: string, flies = true): Promise<void> {
  const row = rows.get(id)
  if (!row) return
  titles.set(id, flies ? row.title : { ...row.title, picture: undefined })
  if (!flies) return
  const from = await row.measure()
  if (from) {
    flight.set({ id, picture: row.title.picture, from })
    // A page that never opens must not leave the row without its picture.
    setTimeout(() => { if (flight.get()?.id === id && !flight.get()?.at) flight.set(null) }, 3_000)
  }
}

/** In the conversation's page: ties the flight to the page transition, both ways. */
export function FlightPage({ id }: { id: string }) {
  const navigation = useNavigation()
  const { progress } = useTransitionProgress()
  const reduced = useReducedMotion()
  const place = useRef<Place | null>(null)
  const headerHeight = useHeaderHeight()
  const { top } = useSafeAreaInsets()
  const { width } = useWindowDimensions()
  const pill = headerPills.use((all) => all[id])
  useEffect(() => {
    if (!pill) return
    place.current = { size: pill.size, x: width / 2 - pill.width / 2 + pill.inset, y: top + (Math.max(headerHeight, top + 44) - top) / 2 - pill.size / 2 }
    const current = flight.get()
    if (current?.id === id && !current.to) flight.set({ ...current, to: place.current })
  }, [headerHeight, id, pill, top, width])
  const attach = useCallback((from: Place, picture: Flight['picture'], leaving: boolean) => {
    const at = leaving ? NativeAnimated.subtract(1, progress) : progress.interpolate({ inputRange: [0, 1], outputRange: [0, 1] })
    flight.set({ id, picture, from, to: place.current ?? undefined, at })
  }, [id, progress])
  // Before the page starts moving, because building a long conversation can hold up the event that says it has.
  useLayoutEffect(() => {
    const current = flight.get()
    if (current?.id !== id || current.at) return
    if (reduced) flight.set(null)
    else attach(current.from, current.picture, false)
  }, [attach, id, reduced])
  useEffect(() => {
    if (reduced) return
    const stops = [
      navigation.addListener('transitionStart' as never, ((event: { data: { closing: boolean } }) => {
        if (!event.data.closing) return
        // Another page going over this one also makes it leave, but it is still underneath.
        const routes = navigation.getState()?.routes ?? []
        const mine = routes.findIndex((route) => (route.params as { id?: string } | undefined)?.id === id)
        const covered = mine >= 0 && mine < routes.length - 1
        const row = rows.get(id)
        if (covered || !row || !place.current) return
        void row.measure().then((from) => { if (from) attach(from, row.title.picture, true) })
      }) as never),
      navigation.addListener('transitionEnd' as never, (() => { if (flight.get()?.id === id) flight.set(null) }) as never),
      navigation.addListener('gestureCancel' as never, (() => { if (flight.get()?.id === id) flight.set(null) }) as never),
    ]
    return () => {
      stops.forEach((stop) => stop())
      // The page goes away as its transition ends.
      if (flight.get()?.id === id) flight.set(null)
    }
  }, [attach, id, navigation, reduced])
  return null
}

/** The size of each conversation's name pill, which is centered, so its picture's place is known. */
const headerPills = createStore<Readonly<Record<string, { width: number; inset: number; size: number }>>>({})
export function reportPill(id: string, width: number, inset: number, size: number): void {
  const current = headerPills.get()[id]
  if (current?.width === width) return
  headerPills.set({ [id]: { width, inset, size } })
}
/** Whether the header's own picture should wait for the one in the air. */
export const useInFlight = (id?: string): boolean => flight.use((value) => Boolean(id) && value?.id === id)

/** Draws the picture in the air, over every page. */
export function FlightLayer() {
  const current = flight.use()
  const [still] = useState(() => new NativeAnimated.Value(0))
  if (!current) return null
  const { from, to = from, at = still, picture } = current
  const between = (start: number, end: number) => (at as NativeAnimated.Value).interpolate({ inputRange: [0, 1], outputRange: [start, end], extrapolate: 'clamp' })
  // Drawn at the larger size and shrunk, so it stays sharp.
  const size = Math.max(from.size, to.size)
  const offset = (place: Place, axis: 'x' | 'y') => place[axis] + place.size / 2 - size / 2
  return (
    <NativeAnimated.View
      pointerEvents="none"
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={{
        position: 'absolute', left: 0, top: 0, width: size, height: size,
        transform: [
          { translateX: between(offset(from, 'x'), offset(to, 'x')) },
          { translateY: between(offset(from, 'y'), offset(to, 'y')) },
          { scale: between(from.size / size, to.size / size) },
        ],
      }}
    >
      {React.cloneElement(picture, { size })}
    </NativeAnimated.View>
  )
}
