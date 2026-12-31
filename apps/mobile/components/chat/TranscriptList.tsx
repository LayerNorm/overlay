import React, { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import {
  AccessibilityInfo, ActivityIndicator, Animated, Pressable, ScrollView, Text, View, useWindowDimensions,
  type StyleProp, type ViewStyle,
} from 'react-native'
import { ChevronDown } from 'lucide-react-native'
import type { Theme } from '../../constants/theme'
import { BottomFade, TopFade } from '../ui/TopFade'
import { GlidingBox } from './GlidingBox'
import {
  applyPageRequest, placeRows, requestNearReader, rowsToMount, UNMEASURED_ROW_HEIGHT,
  type TranscriptPageRequest, type TranscriptPaging,
} from '../../lib/transcriptPaging'

/** How close to the end still counts as reading the newest messages, in points. */
const NEAR_END = 120

/**
 * How long to wait for the scroll event that says the scroll view moved with its rows, in milliseconds. It always sends
 * one, so without it the view never moved.
 */
const SCROLL_SETTLE_MS = 250

/** How long to keep centring a message while the rows around it are measured, and how long it stays highlighted, in ms. */
const GO_TO_MS = 600
const HIGHLIGHT_MS = 2_000

/**
 * A thread opens hidden while its newest rows are measured and the list settles at the end, then fades in, so the
 * reader never sees it draw at the top and jump. It shows after the content stops changing size for a few frames, or
 * after REVEAL_MAX_MS at the latest.
 */
const REVEAL_SETTLE_FRAMES = 2
const REVEAL_MAX_MS = 450
const REVEAL_FADE_MS = 180

/** A message to show. A new object goes there again, even for the same message. */
export type TranscriptTarget = { id: string }

type PageActions = Parameters<typeof applyPageRequest>[2]

function Loader({ label, loading, theme, onPress }: { label: string; loading: boolean; theme: Theme; onPress: () => void }) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ busy: loading, disabled: loading }}
      disabled={loading}
      onPress={onPress}
      style={{ minHeight: 44, alignItems: 'center', justifyContent: 'center' }}
    >
      {loading
        ? <ActivityIndicator size="small" color={theme.textSecondary} />
        : <Text style={{ color: theme.textSecondary, fontSize: 12, fontWeight: '600' }}>{label}</Text>}
    </Pressable>
  )
}

type RowProps<Row> = {
  rowKey: string
  row: Row
  index: number
  visible: boolean
  highlighted: boolean
  /** An empty box's height. */
  height: number | undefined
  gap: 'idle' | 'loading' | null
  glide: boolean
  theme: Theme
  renderRow: (row: Row, index: number) => ReactNode
  onHeight: (rowKey: string, height: number) => void
  onUse: (rowKey: string) => void
  onLoadNewer: () => void
}

/** Scrolling changes which rows are visible, so only the ones that change render again. */
const TranscriptRow = memo(function TranscriptRow<Row>({
  rowKey, row, index, visible, highlighted, height, gap, glide, theme, renderRow, onHeight, onUse, onLoadNewer,
}: RowProps<Row>) {
  return (
    <GlidingBox
      glide={glide}
      collapsable={false}
      style={!visible ? { height } : highlighted ? { backgroundColor: theme.surfaceSubtle, borderRadius: 8 } : undefined}
      // A drag that scrolls the list is cancelled instead, so this is a tap or a long press.
      onTouchEnd={() => onUse(rowKey)}
      onLayout={event => onHeight(rowKey, event.nativeEvent.layout.height)}
    >
      {visible ? renderRow(row, index) : null}
      {visible && gap ? <Loader label="Load more messages" loading={gap === 'loading'} theme={theme} onPress={onLoadNewer} /> : null}
    </GlidingBox>
  )
}) as <Row>(props: RowProps<Row>) => React.ReactElement

/**
 * A room or agent transcript, oldest first. It loads pages as the reader nears them and drops the ones far away.
 *
 * Every loaded row keeps a box of its own, and only the ones near the screen have anything in them. An empty box keeps
 * its row's last height. This isn't a FlatList because a FlatList tracks its rows by number: it allows for rows added
 * above the reader but not for rows removed there, so unloading a page would show the wrong rows. Here the row being
 * read always has its box, and the scroll view holds it still while rows around it change.
 */
export function TranscriptList<Row extends { id: string }>({
  rows, keyOf, renderRow, paging, actions, theme, header, empty, followKey, target = null, keepMounted, contentContainerStyle, keyboardShouldPersistTaps,
}: {
  rows: readonly Row[]
  /** Stays the same when a message on its way is saved. Defaults to its id. */
  keyOf?: (row: Row) => string
  renderRow: (row: Row, index: number) => ReactNode
  paging: TranscriptPaging
  actions: PageActions
  theme: Theme
  header?: ReactNode
  /** Shown when there are no rows. */
  empty?: ReactNode
  /** Goes to the newest message each time this changes, such as when the reader sends one. */
  followKey: number
  /** Centred and highlighted once it is loaded. One that is set when the list first shows is left alone. */
  target?: TranscriptTarget | null
  /** Rows that stay mounted wherever the reader is, such as a reply being written. */
  keepMounted: ReadonlySet<string>
  contentContainerStyle?: StyleProp<ViewStyle>
  keyboardShouldPersistTaps?: 'handled'
}) {
  const { height: windowHeight } = useWindowDimensions()
  const scroll = useRef<ScrollView>(null)
  const heights = useRef(new Map<string, number>())
  const position = useRef({ top: 0, height: windowHeight, headerHeight: 0 })
  /** The last scroll event as it came, to tell which way the reader went. */
  const lastScroll = useRef({ offset: 0, fromEnd: 0 })
  const placed = useRef<ReturnType<typeof placeRows<{ id: string; messageId: string }>>>([])
  /** The first row on screen and how far into it the screen starts. */
  const anchor = useRef<{ id: string; offset: number } | null>(null)
  /** How far rows have moved the reader's place since the last scroll event that included it. */
  const shift = useRef<{ by: number; timer: ReturnType<typeof setTimeout> | undefined }>({ by: 0, timer: undefined })
  const tailHeight = useRef(0)
  const contentHeight = useRef(0)
  const following = useRef(true)
  const goingToEnd = useRef(false)
  const measured = useRef(false)
  const lastRequest = useRef('')
  /** The message being gone to. `until` is set once it is loaded. */
  const goingTo = useRef<{ id: string; until?: number } | null>(null)
  const [highlighted, setHighlighted] = useState<string | null>(null)
  const frame = useRef<number | null>(null)
  /** The rows with something in them, the heights of the boxes that are empty, and any space after the last row. */
  const [shown, setShown] = useState<{ mounted: ReadonlySet<string>; boxes: ReadonlyMap<string, number>; tail: number }>(
    { mounted: new Set(), boxes: new Map(), tail: 0 })
  /** The row last tapped stays mounted, so its focused field, selected text or open steps aren't lost off screen. */
  const [inUse, setInUse] = useState<string | null>(null)
  const [atEnd, setAtEnd] = useState(true)
  /** Everything fits on the screen, so rows move instead of the scroll view. */
  const [short, setShort] = useState(false)
  const [screenReader, setScreenReader] = useState(false)
  const [reduceMotion, setReduceMotion] = useState(false)
  const [opacity] = useState(() => new Animated.Value(rows.length ? 0 : 1))
  const revealed = useRef(false)
  const revealFrame = useRef<{ frame: number | null; count: number }>({ frame: null, count: 0 })
  const keys = useMemo(() => rows.map(row => ({ id: keyOf?.(row) ?? row.id, messageId: row.id })), [keyOf, rows])

  useEffect(() => {
    let active = true
    void AccessibilityInfo.isScreenReaderEnabled().then((on) => { if (active) setScreenReader(on) }).catch(() => undefined)
    const subscription = AccessibilityInfo.addEventListener('screenReaderChanged', setScreenReader)
    return () => { active = false; subscription.remove() }
  }, [])
  useEffect(() => {
    let active = true
    void AccessibilityInfo.isReduceMotionEnabled().then((on) => { if (active) setReduceMotion(on) }).catch(() => undefined)
    const subscription = AccessibilityInfo.addEventListener('reduceMotionChanged', setReduceMotion)
    return () => { active = false; subscription.remove() }
  }, [])

  const reveal = useCallback(() => {
    if (revealed.current) return
    revealed.current = true
    if (revealFrame.current.frame !== null) cancelAnimationFrame(revealFrame.current.frame)
    revealFrame.current.frame = null
    if (reduceMotion) opacity.setValue(1)
    else Animated.timing(opacity, { toValue: 1, duration: REVEAL_FADE_MS, useNativeDriver: true }).start()
  }, [opacity, reduceMotion])
  /** Waits until the content size has held still for a few frames. */
  const revealWhenSettled = useCallback(() => {
    if (revealed.current) return
    revealFrame.current.count = 0
    if (revealFrame.current.frame !== null) return
    const tick = () => {
      revealFrame.current.count += 1
      if (revealFrame.current.count >= REVEAL_SETTLE_FRAMES) reveal()
      else revealFrame.current.frame = requestAnimationFrame(tick)
    }
    revealFrame.current.frame = requestAnimationFrame(tick)
  }, [reveal])
  useEffect(() => {
    const timer = setTimeout(reveal, REVEAL_MAX_MS)
    const frames = revealFrame.current
    return () => {
      clearTimeout(timer)
      if (frames.frame !== null) cancelAnimationFrame(frames.frame)
    }
  }, [reveal])
  // Nothing to settle: an empty thread (drawn from the first frame) or a screen reader shows at once.
  useEffect(() => {
    if (!rows.length || screenReader) reveal()
  }, [reveal, rows.length, screenReader])

  const request = useCallback((next: TranscriptPageRequest) => applyPageRequest(next, paging.pagesOf, actions), [actions, paging.pagesOf])

  const latestUpdate = useRef(() => {})
  const setTop = useCallback((top: number) => {
    position.current.top = top
    const first = placed.current.find(({ bottom }) => bottom > top)
    anchor.current = first ? { id: first.id, offset: top - first.top } : null
  }, [])

  const update = useCallback(() => {
    const { height, headerHeight } = position.current
    const next = placeRows(keys, heights.current, headerHeight)
    placed.current = next
    const end = next.at(-1)?.bottom ?? 0
    const held = anchor.current && next.find(({ id }) => id === anchor.current!.id)
    const heldTop = held ? held.top + anchor.current!.offset : position.current.top
    if (Math.abs(heldTop - position.current.top) >= 1) {
      // Rows changed above the reader. The scroll view moves with them, but an event from before that may still come.
      clearTimeout(shift.current.timer)
      shift.current = { by: shift.current.by + heldTop - position.current.top, timer: setTimeout(() => {
        shift.current.by = 0
        setTop(lastScroll.current.offset)
        latestUpdate.current()
      }, SCROLL_SETTLE_MS) }
    }
    const top = following.current ? Math.max(0, end - height) : heldTop
    setTop(top)
    const screen = { height, top }
    const mounted = rowsToMount(next, screen, keepMounted)
    const boxes = new Map(next.filter(({ id }) => !mounted.has(id)).map(row => [row.id, row.bottom - row.top]))
    // When rows above go, iOS first pulls its place inside the shorter content and then moves it again by what went,
    // which is too far. Until it reports where it is, the content stays long enough for the place it has.
    const tail = tailHeight.current = shift.current.by < 0 ? Math.max(0, Math.ceil(lastScroll.current.offset + height * 2 - end)) : 0
    setShown(current => current.tail === tail && current.mounted.size === mounted.size && current.boxes.size === boxes.size
      && [...mounted].every(id => current.mounted.has(id)) && [...boxes].every(([id, size]) => current.boxes.get(id) === size)
      ? current : { mounted, boxes, tail })
    // Wait for real positions before moving pages.
    if (!measured.current) return
    setShort(revealed.current && end > 0 && end <= height)
    const near = requestNearReader(next.map(({ messageId, top, bottom }) => ({ id: messageId, top, bottom })), screen, paging)
    const key = JSON.stringify(near)
    if (key === lastRequest.current) return
    lastRequest.current = key
    request(near)
  }, [keepMounted, keys, paging, request, setTop])

  const scrollToEnd = useCallback((smooth = true) => {
    // Space after the last row is brief, and the content changes size again when it goes.
    if (!following.current || tailHeight.current) return
    // New words push the rest up smoothly. A jump of more than a screen, or one still opening, happens at once.
    const left = contentHeight.current - position.current.height - lastScroll.current.offset
    if (smooth && revealed.current && !reduceMotion && left > 1 && left < position.current.height) {
      scroll.current?.scrollToEnd({ animated: true })
      return
    }
    scroll.current?.scrollToEnd({ animated: false })
    // Scroll events are throttled, so the one for this may never come.
    lastScroll.current = { offset: Math.max(0, contentHeight.current - position.current.height), fromEnd: 0 }
  }, [reduceMotion])
  /** Returns whether to go there again next frame, as rows near the message are measured. */
  const goToMessage = useCallback((): boolean => {
    const going = goingTo.current
    const row = going && placed.current.find(({ messageId }) => messageId === going.id)
    if (!going || !row) return false
    if (going.until === undefined) {
      going.until = Date.now() + GO_TO_MS
      setHighlighted(going.id)
    } else if (Date.now() > going.until) {
      goingTo.current = null
      return false
    }
    following.current = false
    const { height } = position.current
    const centred = row.top - Math.max(0, height - (row.bottom - row.top)) / 2
    const top = Math.max(0, Math.min(centred, placed.current.at(-1)!.bottom - height))
    if (Math.abs(top - lastScroll.current.offset) > 1) {
      clearTimeout(shift.current.timer)
      shift.current.by = 0
      scroll.current?.scrollTo({ y: top, animated: false })
      setTop(top)
    }
    return true
  }, [setTop])
  const updateSoon = useCallback(() => {
    if (frame.current !== null) return
    const run = () => {
      frame.current = null
      if (goingToEnd.current) scrollToEnd()
      goingToEnd.current = false
      const again = goToMessage()
      latestUpdate.current()
      if (again) frame.current = requestAnimationFrame(run)
    }
    frame.current = requestAnimationFrame(run)
  }, [goToMessage, scrollToEnd])
  useLayoutEffect(() => {
    latestUpdate.current = update
    // Changed pages need a new look even if the same rows are near.
    lastRequest.current = ''
    update()
    if (goingTo.current) updateSoon()
  }, [update, updateSoon])
  useEffect(() => {
    const timers = { frame, shift }
    return () => {
      if (timers.frame.current !== null) cancelAnimationFrame(timers.frame.current)
      clearTimeout(timers.shift.current.timer)
    }
  }, [])

  const onHeight = useCallback((id: string, height: number) => {
    if (heights.current.get(id) === height) return
    heights.current.set(id, height)
    // In a conversation shorter than the screen a taller row doesn't change the content size, yet the scroll view still
    // moves to hold the first row where it was, which puts the last line behind the message bar.
    if (following.current) goingToEnd.current = true
    updateSoon()
  }, [updateSoon])
  const loadNewer = useCallback(() => request({ near: [], load: 'newer' }), [request])

  const stayAtEnd = useCallback((smooth: boolean) => {
    scrollToEnd(smooth)
    updateSoon()
  }, [scrollToEnd, updateSoon])
  /** Waits a frame, so dropping what was being read doesn't move the end that this goes to. */
  const follow = useCallback(() => {
    following.current = true
    goingTo.current = null
    goingToEnd.current = true
    updateSoon()
  }, [updateSoon])
  const gone = useRef(target)
  useEffect(() => {
    if (gone.current === target) return
    gone.current = target
    goingTo.current = target && { id: target.id }
    updateSoon()
  }, [target, updateSoon])
  useEffect(() => {
    if (!highlighted) return
    const timer = setTimeout(() => setHighlighted(null), HIGHLIGHT_MS)
    return () => clearTimeout(timer)
  }, [highlighted])
  const followed = useRef(followKey)
  const { showLatest } = actions
  useEffect(() => {
    if (followed.current === followKey) return
    followed.current = followKey
    showLatest()
    follow()
  }, [follow, followKey, showLatest])

  return (
    <View style={{ flex: 1, minHeight: 0 }}>
      <Animated.View style={{ flex: 1, minHeight: 0, opacity }}>
        <ScrollView
          ref={scroll}
          style={{ flex: 1 }}
          // A short conversation sits at the bottom, next to where you type.
          contentContainerStyle={[{ flexGrow: 1, justifyContent: rows.length || !empty ? 'flex-end' : undefined }, contentContainerStyle]}
          keyboardShouldPersistTaps={keyboardShouldPersistTaps}
          // Pulling the conversation down takes the keyboard with it, as in Messages.
          keyboardDismissMode="interactive"
          // The first child is the header, which stays put while rows load under it. Without rows there is no place to
          // keep, and iOS would move by where the greeting was, which can leave the header off the screen.
          maintainVisibleContentPosition={rows.length ? { minIndexForVisible: 1 } : undefined}
          scrollEventThrottle={16}
          onScrollBeginDrag={() => { goingTo.current = null }}
          onLayout={(event) => {
            position.current.height = event.nativeEvent.layout.height
            // The keyboard is moving the page itself.
            stayAtEnd(false)
          }}
          onContentSizeChange={(_width, height) => {
            measured.current = true
            contentHeight.current = height
            stayAtEnd(true)
            revealWhenSettled()
          }}
          onScroll={(event) => {
            const { contentOffset: { y: offset }, contentSize, layoutMeasurement: { height } } = event.nativeEvent
            const last = lastScroll.current
            const fromEnd = contentSize.height - offset - height
            lastScroll.current = { offset, fromEnd }
            // Only scrolling up moves the reader both nearer the start and further from the end. New rows below only do
            // the second, and losing rows above only the first.
            const held = shift.current.by === 0 && !tailHeight.current
            if (fromEnd < NEAR_END) following.current = true
            else if (held && offset < last.offset - 1 && fromEnd > last.fromEnd + 1) following.current = false
            setAtEnd(following.current)
            position.current.height = height
            const moved = offset + shift.current.by
            const { top } = position.current
            if (Math.abs(moved - top) < Math.abs(offset - top)) setTop(moved)
            else {
              clearTimeout(shift.current.timer)
              shift.current.by = 0
              setTop(offset)
            }
            updateSoon()
          }}
        >
          <View
            collapsable={false}
            onLayout={(event) => {
              position.current.headerHeight = event.nativeEvent.layout.y + event.nativeEvent.layout.height
              updateSoon()
            }}
          >
            {header}
            {paging.hasOlder ? (
              <Loader
                label="Load earlier messages"
                loading={paging.loadingOlder}
                theme={theme}
                onPress={() => request({ near: [], load: 'older' })}
              />
            ) : null}
          </View>
          {rows.length ? rows.map((row, index) => {
            const { id } = keys[index]!
            // A screen reader can only reach rows that exist, so it gets everything that is loaded.
            const visible = screenReader || id === inUse || shown.mounted.has(id)
            return (
              <TranscriptRow
                key={id}
                rowKey={id}
                row={row}
                index={index}
                visible={visible}
                highlighted={row.id === highlighted}
                height={visible ? undefined : shown.boxes.get(id) ?? UNMEASURED_ROW_HEIGHT}
                glide={short && !reduceMotion}
                gap={row.id !== paging.gapAfterId ? null : paging.loadingGap ? 'loading' : 'idle'}
                theme={theme}
                renderRow={renderRow}
                onHeight={onHeight}
                onUse={setInUse}
                onLoadNewer={loadNewer}
              />
            )
          }) : empty}
          {shown.tail ? <View collapsable={false} style={{ height: shown.tail }} /> : null}
        </ScrollView>
      </Animated.View>
      <TopFade />
      <BottomFade />
      {rows.length && !atEnd ? (
        <View pointerEvents="box-none" style={{ position: 'absolute', left: 0, right: 0, bottom: 12, alignItems: 'center' }}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Jump to latest message"
            hitSlop={4}
            onPress={() => { showLatest(); follow() }}
            style={{
              width: 40, height: 40, borderRadius: 20, alignItems: 'center', justifyContent: 'center',
              backgroundColor: theme.surfaceElevated, borderWidth: 1, borderColor: theme.border,
            }}
          >
            <ChevronDown size={17} strokeWidth={1.9} color={theme.textSecondary} />
          </Pressable>
        </View>
      ) : null}
    </View>
  )
}
