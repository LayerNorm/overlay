'use client'

import { createContext, useContext, useMemo } from 'react'
import { useRouter, useSearchParams } from 'next/navigation'

/**
 * Where the settings dialog is: its own search params, kept apart from the page URL underneath.
 * Settings panels read and change their place through these hooks instead of the URL.
 */
export type SettingsLocation = {
  params: URLSearchParams
  /** Moves the dialog to another settings href (`/app/settings?section=…`) and keeps it open. */
  navigate: (href: string) => void
}

export const SettingsLocationContext = createContext<SettingsLocation | null>(null)

/** The settings dialog's params inside the dialog; the page's search params anywhere else. */
export function useSettingsParams(): URLSearchParams {
  const pageParams = useSearchParams()
  const location = useContext(SettingsLocationContext)
  return useMemo(
    () => location?.params ?? new URLSearchParams(pageParams?.toString() ?? ''),
    [location?.params, pageParams],
  )
}

/** Moves within the settings dialog, or navigates the page when used outside it. */
export function useSettingsNavigate(): (href: string) => void {
  const router = useRouter()
  const location = useContext(SettingsLocationContext)
  return location?.navigate ?? router.push
}
