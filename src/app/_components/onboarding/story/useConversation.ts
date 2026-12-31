'use client'

import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { STOP } from './story-content'

type NewItem<Control> = { kind: 'overlay' | 'user'; body: ReactNode } | { kind: 'typing' } | { kind: 'control'; control: Control }
export type Item<Control = string> = NewItem<Control> & { id: number }
type Pending<Control> = { control: Control; resolve(value: unknown): void; reject(reason: unknown): void }

/** These stay on screen after the answer, until it is saved: a failure must not lose what was typed. */
const KEPT: ReadonlySet<unknown> = new Set(['memories', 'task', 'agents'])

/**
 * The texting itself: Overlay types and speaks, the person answers, and the page scrolls along. A script awaits these
 * one after another; `Answers` names each control and what it answers with. `restart` stops the script that is playing (its next wait rejects with STOP) and clears the page.
 */
export function useConversation<Answers extends object>() {
  type Control = keyof Answers & string
  const [items, setItems] = useState<Item<Control>[]>([])
  const [leaving, setLeaving] = useState(false)
  const scroller = useRef<HTMLDivElement>(null)
  const reduce = useRef(false)
  const run = useRef(0)
  const nextId = useRef(0)
  const pending = useRef<Pending<Control> | null>(null)

  /** Waits. With reduced motion, a wait that is only for `motion` is cut short; time to read never is. */
  const sleep = useCallback((ms: number, motion = false) => {
    const id = run.current
    return new Promise<void>((resolve, reject) => window.setTimeout(() => (id === run.current ? resolve() : reject(STOP)), motion && reduce.current ? Math.min(ms, 60) : ms))
  }, [])
  /** Shows what was just added, without pushing the question itself off the top. */
  const follow = useCallback(() => requestAnimationFrame(() => {
    const node = scroller.current
    if (!node) return
    const end = node.scrollHeight - node.clientHeight
    const said = [...node.querySelectorAll<HTMLElement>('[data-said="overlay"]')].at(-1)
    const top = said && node.querySelector('[data-control]') ? Math.min(end, Math.max(0, said.offsetTop - 70)) : end
    node.scrollTo({ top, behavior: reduce.current ? 'auto' : 'smooth' })
  }), [])
  const put = useCallback((item: NewItem<Control>) => {
    const id = ++nextId.current
    setItems((list) => [...list, { ...item, id }])
    follow()
    return id
  }, [follow])
  const drop = useCallback((id: number) => setItems((list) => list.filter((item) => item.id !== id)), [])
  const dropControl = useCallback((control: Control) => setItems((list) => list.filter((item) => item.kind !== 'control' || item.control !== control)), [])

  const say = useCallback(async (body: ReactNode, length = typeof body === 'string' ? body.length : 60) => {
    const typing = put({ kind: 'typing' })
    await sleep(480 + Math.min(length * 9, 640), true)
    drop(typing)
    put({ kind: 'overlay', body })
    await sleep(420)
  }, [drop, put, sleep])
  const reply = useCallback((body: string) => { put({ kind: 'user', body }) }, [put])
  const clear = useCallback(async () => {
    setLeaving(true)
    await sleep(300, true)
    setItems([]); setLeaving(false)
  }, [sleep])
  /** Shows a control and waits for its answer. Asking `again` waits on the one that is still on screen. */
  const ask = useCallback(<K extends Control>(control: K, again = false): Promise<Answers[K]> => {
    if (!again) put({ kind: 'control', control })
    return new Promise((resolve, reject) => {
      pending.current = {
        control, reject,
        resolve: (value) => { if (!KEPT.has(control)) dropControl(control); resolve(value as Answers[K]) },
      }
    })
  }, [dropControl, put])
  const answer = useCallback(<K extends Control>(control: K, value: Answers[K]) => {
    const waiting = pending.current
    if (waiting?.control !== control) return
    pending.current = null
    waiting.resolve(value)
  }, [])
  const stop = useCallback(() => {
    run.current += 1
    pending.current?.reject(STOP)
    pending.current = null
  }, [])
  const restart = useCallback(() => { stop(); setItems([]); setLeaving(false) }, [stop])
  useEffect(() => { reduce.current = window.matchMedia('(prefers-reduced-motion: reduce)').matches }, [])

  return { items, leaving, scroller, reduce, sleep, say, reply, clear, ask, answer, dropControl, stop, restart }
}
