import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import AsyncStorage from '@react-native-async-storage/async-storage'

/** How long an accepted message may take to show up as a running reply before the next one goes. */
const REPLY_START_MS = 2_000
/** A longer list, such as one with photos, is only kept while the app is open. */
const MAX_SAVED_LENGTH = 200_000
const storageKey = (scope: string) => `overlay.queue.v1:${scope}`

export type Waiting<Message> = { id: string; text: string; message: Message }
type Queue<Message> = { scope: string | null; items: Waiting<Message>[]; paused: boolean; loaded: boolean }

export type MessageQueue<Message> = {
  items: Waiting<Message>[]
  /** Nothing goes until the person sends something: they pressed Stop, or a message could not be sent. */
  paused: boolean
  add: (text: string, message: Message) => void
  remove: (id: string) => void
  move: (id: string, by: -1 | 1) => void
  /** Takes a message out of the list to change it. */
  take: (id: string) => Waiting<Message> | null
  sendNow: (id: string) => void
  pause: () => void
  /** The conversation got its real name: the list goes with it. */
  rename: (scope: string) => void
}

/**
 * Messages that wait for the running reply, oldest first, one per reply. `scope` names the conversation, and
 * `saved` keeps the list on this phone after leaving it; a chat that isn't saved anywhere yet only holds it in memory.
 * `send` resolves true once the message was accepted; one that wasn't comes back to the front and pauses the list.
 */
export function useMessageQueue<Message>({ scope, saved, running, ready, send, stop }: {
  scope: string | null
  saved: boolean
  running: boolean
  /** False while the conversation can't be sent to yet. */
  ready: boolean
  send: (message: Message) => Promise<boolean>
  stop: () => void | Promise<void>
}): MessageQueue<Message> {
  const [queue, setQueue] = useState<Queue<Message>>({ scope, items: [], paused: false, loaded: !saved })
  if (queue.scope !== scope) {
    setQueue({ scope, items: [], paused: false, loaded: !saved })
  }
  const latest = useRef({ send, stop, running, items: queue.items })
  useLayoutEffect(() => { latest.current = { send, stop, running, items: queue.items } })

  useEffect(() => {
    if (!scope || !saved) return
    let active = true
    void AsyncStorage.getItem(storageKey(scope)).catch(() => null).then((stored) => {
      if (!active) return
      const items = readSaved<Message>(stored)
      setQueue((current) => current.scope === scope && !current.loaded ? { ...current, loaded: true, items: [...items, ...current.items] } : current)
    })
    return () => { active = false }
  }, [saved, scope])
  useEffect(() => {
    if (!queue.scope || !queue.loaded || !saved) return
    const text = queue.items.length ? JSON.stringify(queue.items) : ''
    void (text && text.length <= MAX_SAVED_LENGTH
      ? AsyncStorage.setItem(storageKey(queue.scope), text)
      : AsyncStorage.removeItem(storageKey(queue.scope))).catch(() => undefined)
  }, [queue.scope, queue.items, queue.loaded, saved])

  // A reply that starts while the list is paused was asked for by the person, so the list goes on after it.
  const [wasRunning, setWasRunning] = useState(running)
  if (wasRunning !== running) {
    setWasRunning(running)
    if (running && queue.paused) setQueue({ ...queue, paused: false })
  }

  /** The message on its way. Stopping its reply lets go of it, however long its connection takes to close. */
  const sending = useRef<string | null>(null)
  const stopping = useRef(false)
  /** The message being sent has had its reply, so the next one needn't wait for it to appear. */
  const replied = useRef(false)
  const startBy = useRef(0)
  const [recheck, setRecheck] = useState(0)
  useEffect(() => {
    if (running) { startBy.current = 0; replied.current = true }
    if (running || !ready || !queue.loaded || queue.paused || !queue.items.length || sending.current || stopping.current) return
    const wait = startBy.current - Date.now()
    if (wait > 0) {
      const timer = setTimeout(() => setRecheck((value) => value + 1), wait)
      return () => clearTimeout(timer)
    }
    const next = queue.items[0]!
    const from = queue.scope
    sending.current = next.id
    replied.current = false
    // eslint-disable-next-line react-hooks/set-state-in-effect -- The message leaves the list as it is sent.
    setQueue((current) => ({ ...current, items: current.items.filter((item) => item.id !== next.id) }))
    void latest.current.send(next.message).catch(() => false).then((accepted) => {
      const letGo = sending.current !== next.id
      if (!letGo) sending.current = null
      if (letGo && accepted) return
      if (accepted) startBy.current = replied.current ? 0 : Date.now() + REPLY_START_MS
      else setQueue((current) => current.scope === from ? { ...current, paused: true, items: [next, ...current.items] } : current)
      setRecheck((value) => value + 1)
    })
  }, [queue, ready, recheck, running])

  const change = useCallback((next: (items: Waiting<Message>[]) => Waiting<Message>[], paused?: boolean) => {
    setQueue((current) => ({ ...current, items: next(current.items), paused: paused ?? current.paused }))
  }, [])
  const add = useCallback((text: string, message: Message) => {
    change((items) => [...items, { id: `${Date.now()}-${Math.random().toString(36).slice(2)}`, text, message }], false)
  }, [change])
  const remove = useCallback((id: string) => change((items) => items.filter((item) => item.id !== id)), [change])
  const move = useCallback((id: string, by: -1 | 1) => change((items) => moved(items, id, by)), [change])
  const take = useCallback((id: string) => {
    const item = latest.current.items.find((candidate) => candidate.id === id) ?? null
    if (item) remove(id)
    return item
  }, [remove])
  const sendNow = useCallback((id: string) => {
    change((items) => [...items.filter((item) => item.id === id), ...items.filter((item) => item.id !== id)], false)
    if (!latest.current.running) return
    // Sent only once the stop has landed, so it can never stop the reply this message starts.
    stopping.current = true
    void Promise.resolve(latest.current.stop()).catch(() => undefined).finally(() => {
      stopping.current = false
      sending.current = null
      setRecheck((value) => value + 1)
    })
  }, [change])
  const pause = useCallback(() => {
    sending.current = null
    setQueue((current) => current.items.length ? { ...current, paused: true } : current)
  }, [])
  const rename = useCallback((next: string) => setQueue((current) => ({ ...current, scope: next, loaded: true })), [])
  return { items: queue.items, paused: queue.paused, add, remove, move, take, sendNow, pause, rename }
}

export function moved<Item extends { id: string }>(items: Item[], id: string, by: -1 | 1): Item[] {
  const from = items.findIndex((item) => item.id === id)
  const to = from + by
  if (from < 0 || to < 0 || to >= items.length) return items
  const next = [...items]
  ;[next[from], next[to]] = [next[to]!, next[from]!]
  return next
}

function readSaved<Message>(saved: string | null): Waiting<Message>[] {
  try {
    const items: unknown = JSON.parse(saved ?? '[]')
    return Array.isArray(items) ? items.filter((item) => typeof item?.id === 'string' && typeof item.text === 'string' && item.message) : []
  } catch {
    return []
  }
}
