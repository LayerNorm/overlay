import { useCallback, useEffect, useRef } from 'react'
import { resolveWorkspaceSurface } from '@/shared/workspaces/routing'

type Router = { push(href: string): void; replace(href: string): void }

/** How often, and how many times, a move that was cancelled is tried again. */
const RETRY_MS = 1_000
const RETRIES = 8

const surfaceOf = (href: string) => resolveWorkspaceSurface(new URL(href, 'https://workspace.invalid').pathname)

/**
 * What to do about a move from one page to another, given the page that is open now: it arrived, it was cancelled and
 * should be tried again, or the person has gone somewhere else and must be left there.
 */
function moveState(from: string, target: string, current: string): 'arrived' | 'retry' | 'elsewhere' {
  const now = surfaceOf(current)
  if (now === surfaceOf(target)) return 'arrived'
  return now === surfaceOf(from) ? 'retry' : 'elsewhere'
}

/**
 * Leaves a screen that covers the page (setup) for another page, and makes sure it gets there. Revealing the page
 * mounts it, and it then rewrites its own address: `WorkspaceScopedContentBoundary` makes it canonical, and Agents
 * opens a thread. Such a rewrite cancels a move that is still pending. Effects run child first, so this one runs after
 * the first rewrite and again when the path changes; a later rewrite changes only the query, so a timer checks too.
 * `revealed` must change when the page is revealed.
 */
export function useLeaveToAgents(router: Router, pathname: string | null, revealed: unknown) {
  const pending = useRef<{ from: string; target: string } | null>(null)
  const timer = useRef<ReturnType<typeof setInterval> | undefined>(undefined)
  const open = useRef(pathname ?? '')
  const check = useCallback(() => {
    if (!pending.current) return
    const { from, target } = pending.current
    if (moveState(from, target, open.current) === 'retry') return router.replace(target)
    pending.current = null
    clearInterval(timer.current)
  }, [router])
  useEffect(() => { open.current = pathname ?? ''; check() }, [check, pathname, revealed])
  useEffect(() => () => clearInterval(timer.current), [])
  return useCallback((href: string) => {
    pending.current = { from: open.current, target: href }
    router.push(href)
    clearInterval(timer.current)
    let left = RETRIES
    timer.current = setInterval(() => {
      check()
      if (--left <= 0) { pending.current = null; clearInterval(timer.current) }
    }, RETRY_MS)
  }, [check, router])
}
