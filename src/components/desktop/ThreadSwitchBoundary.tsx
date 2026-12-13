'use client'

import { createContext, useCallback, useContext, useLayoutEffect, useRef, useState, type ReactNode } from 'react'

type Switch = { source: string; view: ReactNode; draft: string; target?: string }
type Begin = (draft: string) => (target?: string) => void
const BeginSwitch = createContext<Begin>(() => () => {})
const Destination = createContext<{ draft: string; ready: () => void } | null>(null)

export function useBeginThreadSwitch() {
  return useContext(BeginSwitch)
}

/** Only the incoming composer gets the draft, once. Never store a local draft in browser storage. */
export function useSwitchDraft() {
  const destination = useContext(Destination)
  return useState(() => destination?.draft)[0]
}

export function useThreadSwitchReady(ready: boolean) {
  const destination = useContext(Destination)
  useLayoutEffect(() => {
    if (ready) destination?.ready()
  }, [destination, ready])
}

/**
 * Scoped to one workspace and agent. Keep the outgoing thread mounted but inert while its
 * replacement passes the normal scope checks and loads. The keyed destination mounts once.
 */
export function ThreadSwitchBoundary({ id, children, available }: {
  id: string
  children: ReactNode
  available: boolean
}) {
  const [move, setMove] = useState<Switch | null>(null)
  const current = useRef(children)
  useLayoutEffect(() => { current.current = children }, [children])
  const begin = useCallback<Begin>((draft) => {
    const pending = { source: id, view: current.current, draft }
    setMove(pending)
    return (target) => setMove(previous => {
      if (previous !== pending) return previous
      return target ? { ...pending, target } : null
    })
  }, [id])

  // Selecting another thread cancels the handoff. A failed destination must eventually show
  // its real error even if the live thread list never catches up with the mutation.
  const switching = move && (id === move.source || id === move.target) ? move : null
  if (move && !switching) setMove(null)
  useLayoutEffect(() => {
    if (!switching?.target) return
    const timer = window.setTimeout(() => setMove(null), 5000)
    return () => window.clearTimeout(timer)
  }, [switching])

  const incoming = id === switching?.target
  const slot = (key: string, view: ReactNode, waiting: boolean, outgoing: boolean) => (
    <div key={key} className={waiting ? 'invisible absolute inset-0 flex' : 'contents'} inert={waiting || outgoing}>
      <Destination.Provider value={waiting && switching ? { draft: switching.draft, ready: () => setMove(null) } : null}>
        {view}
      </Destination.Provider>
    </div>
  )
  return (
    <BeginSwitch.Provider value={begin}>
      {switching ? slot(switching.source, switching.view, false, true) : null}
      {(!switching || (incoming && available)) ? slot(id, children, incoming, false) : null}
    </BeginSwitch.Provider>
  )
}

export function threadSwitchView(id: string | null, view: ReactNode, available = true) {
  return id ? <ThreadSwitchBoundary id={id} available={available}>{view}</ThreadSwitchBoundary> : view
}
