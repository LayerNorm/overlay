'use client'

import { useState, type ComponentProps } from 'react'
import dynamic from 'next/dynamic'
import { preloadWhenIdle } from '@/shared/app/preload-when-idle'

// The new-agent dialog loads on first use, not with every agent page.
const loadNewAgentDialog = () => import('./NewAgentDialog')
const LazyNewAgentDialog = dynamic(
  () => loadNewAgentDialog().then((module) => ({ default: module.NewAgentDialog })),
  { loading: () => null },
)
// Ready by the time someone clicks New agent, without competing with startup.
preloadWhenIdle(loadNewAgentDialog)

type NewAgentDialogProps = ComponentProps<typeof import('./NewAgentDialog').NewAgentDialog>

/** Mounts the dialog the first time it opens and keeps it mounted, so closing it still animates. */
export function NewAgentDialog(props: NewAgentDialogProps) {
  const [opened, setOpened] = useState(props.open)
  if (props.open && !opened) setOpened(true)
  return opened ? <LazyNewAgentDialog {...props} /> : null
}

/**
 * Records the opened thread in the address. When only the query changes the page already has everything it needs, so
 * the address is updated in place (Next keeps `useSearchParams` in step) instead of asking the server to render the
 * same page again, which was a full extra round trip before the first thread appeared.
 */
export function replaceThreadAddress(router: { replace(href: string): void }, href: string): void {
  const next = new URL(href, window.location.href)
  if (next.origin === window.location.origin && next.pathname === window.location.pathname) {
    window.history.replaceState(null, '', `${next.pathname}${next.search}${next.hash}`)
    return
  }
  router.replace(href)
}
