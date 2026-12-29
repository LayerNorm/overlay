'use client'

import { useSyncExternalStore, type ComponentProps } from 'react'
import { ConfirmDialog } from '@overlay/ui/overlays'

type ConfirmRequest = Pick<ComponentProps<typeof ConfirmDialog>, 'title' | 'description' | 'confirmLabel' | 'destructive'>
type Pending = { request: ConfirmRequest; open: boolean; answer(confirmed: boolean): void }

let current: Pending | null = null
const listeners = new Set<() => void>()
const change = (next: Pending | null) => {
  current = next
  for (const listener of listeners) listener()
}
const subscribe = (listener: () => void) => {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
    if (listeners.size === 0) settle(false)
  }
}

function settle(confirmed: boolean) {
  if (!current?.open) return
  const { answer } = current
  // The words stay while the dialog closes.
  change({ ...current, open: false })
  answer(confirmed)
}

/** Asks before an action with the app's own dialog, where `window.confirm` would show the browser's. */
export function confirmAction(request: ConfirmRequest): Promise<boolean> {
  settle(false)
  if (listeners.size === 0) return Promise.resolve(false)
  return new Promise((answer) => change({ request, open: true, answer }))
}

/** Mounted once for the app. The question stays when the panel that asked it closes. */
export function ConfirmActionHost() {
  const pending = useSyncExternalStore(subscribe, () => current, () => null)
  return pending
    ? <ConfirmDialog {...pending.request} isOpen={pending.open} onConfirm={() => settle(true)} onCancel={() => settle(false)} /> : null
}
