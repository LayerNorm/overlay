'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { flyCard } from '../story/story-flights'
import { IN_MORE, RAIL, STOP } from '../story/story-content'
import type { Sidebar } from '../story/StoryRail'
import { useConversation } from '../story/useConversation'

export const messageOf = (failure: unknown) => (failure instanceof Error ? failure.message : 'Something went wrong. Please try again.')

/** What a workspace's setup and a teammate's welcome share: the conversation, its page and trying again after a failure. */
export function useSetupScript<Answers extends { retry: void }>() {
  const talk = useConversation<Answers>()
  const { ask, sleep, reduce } = talk
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [gone, setGone] = useState(false)
  const [landing, setLanding] = useState<string | null>(null)
  // They know the app already, so its sidebar is there from the start.
  const [sidebar, setSidebar] = useState<Sidebar>({ shown: true, lit: new Set([...RAIL, ...IN_MORE].map((item) => item.key)), current: 'agents', badge: false, tip: null, menu: [] })
  const stage = useRef<HTMLDivElement>(null)
  const main = useRef<HTMLDivElement>(null)
  const layer = useRef<HTMLDivElement>(null)
  const slots = useRef(new Map<string, HTMLSpanElement>())
  const taskCard = useRef<HTMLDivElement>(null)

  /** Tries once, showing a failure under the conversation. */
  const attempt = useCallback(async (work: () => Promise<unknown>): Promise<boolean> => {
    setBusy(true); setError(null)
    try { await work(); return true } catch (failure) {
      if (failure === STOP) throw failure
      setError(messageOf(failure))
      return false
    } finally { setBusy(false) }
  }, [])
  /** Tries until it works, with a button to try again. */
  const insist = useCallback(async <T,>(work: () => Promise<T>): Promise<T> => {
    const done: { value?: T } = {}
    while (!await attempt(async () => { done.value = await work() })) { await ask('retry' as keyof Answers & string); setError(null) }
    return done.value as T
  }, [ask, attempt])
  /** Something on the page travels to its place beside the conversation. */
  const fly = useCallback(async (card: HTMLElement | null | undefined, slot: HTMLElement | null | undefined) => {
    if (!reduce.current && card && slot && slot.getClientRects().length && stage.current && layer.current) await flyCard({ card, slot, stage: stage.current, layer: layer.current, sleep })
  }, [reduce, sleep])
  /** The first task lands on Work. */
  const landTask = useCallback(async () => {
    await fly(taskCard.current, slots.current.get('work'))
    setSidebar((now) => ({ ...now, badge: true })); setLanding('work')
  }, [fly])
  useEffect(() => { if (landing) { const timer = window.setTimeout(() => setLanding(null), 520); return () => window.clearTimeout(timer) } }, [landing])

  return { ...talk, busy, error, setError, gone, setGone, landing, sidebar, setSidebar, slots, taskCard, stage, main, layer, attempt, insist, fly, landTask }
}
