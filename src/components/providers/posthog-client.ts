import type { PostHog } from 'posthog-js'
import { isChromeExtensionFrame } from '@/components/chrome/chrome-extension'
import { isDesktopShell } from '@/components/desktop/desktop-bridge-loader'
import { cleanPostHogEvent } from '@/shared/security/analytics-privacy'

let client: Promise<PostHog | null> | null = null

/**
 * The Chrome side panel can show the title and address of any site the person is on, and the desktop app can show
 * private threads. These features record what is on the page, and PostHog's own settings can turn them on remotely
 * unless the code turns them off.
 */
const NO_PAGE_RECORDING = { disable_session_recording: true, capture_heatmaps: false, capture_dead_clicks: false }

function envFeatureEnabled(name: string): boolean {
  const value = process.env[`NEXT_PUBLIC_${name}`] ?? process.env[name]
  return !['0', 'false', 'no', 'off'].includes((value ?? '').trim().toLowerCase())
}

function resolvePersistence(): 'localStorage' | 'memory' {
  try {
    const probeKey = '__overlay_posthog_probe__'
    window.localStorage.setItem(probeKey, '1')
    window.localStorage.removeItem(probeKey)
    return 'localStorage'
  } catch {
    return 'memory'
  }
}

export function posthogConfigured(): boolean {
  return Boolean(
    process.env.NEXT_PUBLIC_POSTHOG_TOKEN?.trim() && process.env.NEXT_PUBLIC_POSTHOG_HOST?.trim(),
  )
}

export function clientObservabilityContext(route?: string): Record<string, string> {
  return {
    deployment: process.env.NEXT_PUBLIC_OVERLAY_DEPLOYMENT_ID?.trim() || 'web',
    environment: process.env.NEXT_PUBLIC_OVERLAY_DEPLOYMENT_ENV?.trim() || 'unknown',
    release: process.env.NEXT_PUBLIC_OVERLAY_RELEASE?.trim() || 'unknown',
    ...(route ? { route } : {}),
  }
}

/**
 * Loads and initializes posthog-js once, on first use, so analytics never sits in
 * the startup JavaScript. Calls made before it loads run in order once it is ready.
 * Resolves null when analytics is disabled, unconfigured or failed to initialize.
 */
export function loadPosthog(): Promise<PostHog | null> {
  client ??= (async () => {
    const token = process.env.NEXT_PUBLIC_POSTHOG_TOKEN?.trim()
    const host = process.env.NEXT_PUBLIC_POSTHOG_HOST?.trim()
    if (typeof window === 'undefined' || !envFeatureEnabled('OVERLAY_FEATURE_ANALYTICS') || !token || !host) return null
    try {
      const { default: posthog } = await import('posthog-js')
      posthog.init(token, {
        api_host: host,
        defaults: '2026-01-30',
        autocapture: false,
        capture_pageview: false,
        capture_pageleave: true,
        persistence: resolvePersistence(),
        before_send: cleanPostHogEvent,
        // Flags are checked on the server. The browser's request for them sends the visit's first address, and
        // before_send never sees it.
        advanced_disable_feature_flags: true,
        ...(isChromeExtensionFrame() || isDesktopShell() ? NO_PAGE_RECORDING : {}),
      })
      posthog.register(clientObservabilityContext())
      return posthog
    } catch (error) {
      console.warn('[PostHog] Client init failed; analytics disabled for this session.', error)
      return null
    }
  })()
  return client
}

export function withPosthog(action: (posthog: PostHog) => void): void {
  void loadPosthog().then((posthog) => {
    if (!posthog) return
    try {
      action(posthog)
    } catch {
      // ignore blocked storage / init failures (common on mobile Safari private mode)
    }
  })
}
