'use client'

import { useSyncExternalStore } from 'react'

export type VisitorPlatform = 'mac' | 'windows' | 'linux' | 'other'

/** A Mac, as far as the browser says. An iPad reports itself as a Mac but has a touch screen. */
export function detectVisitorPlatform(nav: Pick<Navigator, 'platform' | 'userAgent' | 'maxTouchPoints'>): VisitorPlatform {
  const ua = nav.userAgent || ''
  if (/Android|CrOS|iPhone|iPad|Windows Phone/i.test(ua)) return 'other'
  if (/Windows NT/i.test(ua) || /^Win/i.test(nav.platform)) return 'windows'
  if (/Linux (x86_64|amd64)/i.test(ua + ' ' + nav.platform)) return 'linux'
  const mac = /Mac/i.test(nav.platform || '') || /Macintosh/i.test(nav.userAgent || '')
  return mac && (nav.maxTouchPoints ?? 0) <= 1 ? 'mac' : 'other'
}

const subscribe = () => () => {}
const read = (): VisitorPlatform => detectVisitorPlatform(navigator)

/**
 * The visitor's computer, for choosing the matching installer. Null on
 * the server and until the page hydrates, because marketing pages are static.
 */
export function useVisitorPlatform(): VisitorPlatform | null {
  return useSyncExternalStore<VisitorPlatform | null>(subscribe, read, () => null)
}
