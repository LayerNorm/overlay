'use client'

import { useState, useSyncExternalStore } from 'react'
import type { GaugeMode } from './sidebarUsage'

function subscribeDisplay(refresh: () => void) {
  window.addEventListener('storage', refresh)
  window.addEventListener('overlay:gauge-display', refresh)
  return () => {
    window.removeEventListener('storage', refresh)
    window.removeEventListener('overlay:gauge-display', refresh)
  }
}

function readMode(key: string): GaugeMode {
  try {
    const saved = window.localStorage.getItem(key)
    if (saved === 'remaining' || saved === 'minimal') return saved
  } catch {
    // Private windows can block storage.
  }
  return 'used'
}

export function useGaugeDisplay(userId?: string) {
  const key = 'overlay.usage-display.' + userId
  const saved = useSyncExternalStore(subscribeDisplay, () => readMode(key), (): GaugeMode => 'used')
  const [choice, setChoice] = useState<{ key: string; mode: GaugeMode }>()
  function onChange(mode: GaugeMode) {
    try {
      window.localStorage.setItem(key, mode)
      setChoice(undefined)
      window.dispatchEvent(new Event('overlay:gauge-display'))
    } catch {
      setChoice({ key, mode })
    }
  }
  return { mode: choice?.key === key ? choice.mode : saved, onChange }
}
