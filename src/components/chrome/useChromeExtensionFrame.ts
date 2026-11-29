'use client'

import { useSyncExternalStore } from 'react'
import { isChromeExtensionFrame } from './chrome-extension'

const subscribe = () => () => undefined

/** Whether this is the Chrome side panel. False on the server and the first client render, so hydration matches. */
export function useChromeExtensionFrame(): boolean {
  return useSyncExternalStore(subscribe, isChromeExtensionFrame, () => false)
}
