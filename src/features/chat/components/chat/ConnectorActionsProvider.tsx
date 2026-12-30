'use client'

import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from 'react'
import { MONOCHROME_CONNECTOR_LOGOS, type ConnectedIntegrationsResponse } from '@overlay/app-core'
import { CONNECT_LINK_TTL_MS } from '@overlay/chat-core/connect-cards'
import type { GeneratedEmailDraftData } from '@overlay/chat-core/generated-ui'
import { MarkdownConnectorActionsContext, useMarkdownConnectorActions, type GeneratedUiConnectorActions } from '@overlay/chat-react'
import { toast } from '@overlay/ui/primitives'
import { useOverlayCapabilities } from '@/components/providers/CapabilitiesProvider'
import { overlayAppClient } from '@/shared/app/overlay-app-client'
import { safeHttpUrl } from '@/shared/security/safe-url'
import {
  notifyIntegrationsChanged,
  rememberIntegrationAttempt,
  subscribeIntegrationsChanged,
  subscribeIntegrationsFailed,
} from '@/shared/integrations/integrations-events'
import {
  getIntegrationLogoUrl,
  integrationLogosVersion,
  lookUpIntegration,
  resolveSlugFromName,
  setIntegrationLogoUrl,
  subscribeIntegrationLogos,
} from '@/shared/integrations/integration-logo-cache'

const POLL_MS = 4_000

type Attempt = { id: string; startedAt: number; state: 'connecting' | 'failed' | 'expired' }

function formatCsv(value?: string[]): string {
  return value?.join(', ') ?? ''
}

function gmailComposeUrl(data: GeneratedEmailDraftData): string {
  return `https://mail.google.com/mail/?view=cm&fs=1&to=${encodeURIComponent(formatCsv(data.to))}&cc=${encodeURIComponent(formatCsv(data.cc))}&bcc=${encodeURIComponent(formatCsv(data.bcc))}&su=${encodeURIComponent(data.subject)}&body=${encodeURIComponent(data.body)}`
}

function connectorSlug(serviceName: string, slug?: string): string | null {
  return slug?.trim() || resolveSlugFromName(serviceName)
}

function openExternalUrl(url: string) {
  // Model-authored URL: normalizeGeneratedUiData already drops non-http(s),
  // this is the second gate so the sink is never reachable with javascript:.
  const safe = safeHttpUrl(url)
  if (safe) window.open(safe, '_blank', 'noopener,noreferrer')
}

function openEmailDraft(data: GeneratedEmailDraftData) {
  window.open(gmailComposeUrl(data), '_blank', 'noopener,noreferrer')
}

/**
 * One live view of the person's connections, or of the workspace's own (`account: 'workspace'`). Nothing loads until a card
 * on screen asks about an app.
 */
function useConnectorActions(enabled: boolean, account: 'own' | 'workspace' = 'own'): GeneratedUiConnectorActions {
  const [active, setActive] = useState(false)
  const [connected, setConnected] = useState<ReadonlySet<string>>(() => new Set())
  const [attempts, setAttempts] = useState<Readonly<Record<string, Attempt>>>({})
  const logosVersion = useSyncExternalStore(subscribeIntegrationLogos, integrationLogosVersion, () => 0)

  const loadConnected = useCallback(async () => {
    try {
      const data = await overlayAppClient.integrations.get<ConnectedIntegrationsResponse>(account === 'workspace' ? { view: 'workspace' } : undefined)
      const next = new Set(data.connected ?? [])
      setConnected((current) => current.size === next.size && [...next].every((slug) => current.has(slug)) ? current : next)
      for (const item of data.items ?? data.data ?? []) {
        if (item.slug) setIntegrationLogoUrl(item.slug, item.logoUrl ?? null)
      }
    } catch {
      // Keep what is known; the next check tries again.
    }
  }, [account])

  useEffect(() => {
    if (!enabled || !active) return
    const first = window.setTimeout(() => void loadConnected(), 0)
    const refresh = () => void loadConnected()
    const unsubscribe = subscribeIntegrationsChanged(refresh)
    // Signing in finishes in another tab, which cannot always say so.
    window.addEventListener('focus', refresh)
    return () => {
      window.clearTimeout(first)
      unsubscribe()
      window.removeEventListener('focus', refresh)
    }
  }, [active, enabled, loadConnected])

  const waiting = Object.entries(attempts).some(([slug, attempt]) => attempt.state === 'connecting' && !connected.has(slug))
  useEffect(() => {
    if (!waiting) return
    const timer = window.setInterval(() => {
      const cutoff = Date.now() - CONNECT_LINK_TTL_MS
      setAttempts((current) => Object.values(current).some((item) => item.state === 'connecting' && item.startedAt < cutoff)
        ? Object.fromEntries(Object.entries(current).map(([slug, item]) =>
          [slug, item.state === 'connecting' && item.startedAt < cutoff ? { ...item, state: 'expired' as const } : item]))
        : current)
      void loadConnected()
    }, POLL_MS)
    return () => window.clearInterval(timer)
  }, [loadConnected, waiting])

  const failureListeners = useRef(new Map<string, () => void>())
  useEffect(() => {
    const listeners = failureListeners.current
    return () => { for (const stop of listeners.values()) stop() }
  }, [])

  const connect = useCallback(async (serviceName: string, slug?: string) => {
    const resolved = connectorSlug(serviceName, slug)
    if (!resolved) return
    const id = window.crypto.randomUUID()
    const settle = (state: Attempt['state'] | null) => setAttempts((current) => {
      if (state === 'connecting') return { ...current, [resolved]: { id, startedAt: Date.now(), state } }
      if (current[resolved]?.id !== id) return current
      const { [resolved]: attempt, ...rest } = current
      return state ? { ...rest, [resolved]: { ...attempt!, state } } : rest
    })
    // Opened before any await so the browser treats the sign-in page as asked for, not a blocked popup.
    const tab = window.open('about:blank', '_blank')
    rememberIntegrationAttempt(tab, id)
    setActive(true)
    settle('connecting')
    failureListeners.current.get(resolved)?.()
    failureListeners.current.set(resolved, subscribeIntegrationsFailed(id, () => settle('failed')))
    try {
      const res = await overlayAppClient.integrations.connectResponse({
        action: 'connect', providerKey: resolved, ...(account === 'workspace' ? { scope: 'workspace' as const } : {}),
      })
      const data = (await res.json().catch(() => ({}))) as { redirectUrl?: string | null; connectionId?: string | null; error?: unknown }
      const redirectUrl = res.ok ? safeHttpUrl(data.redirectUrl) : null
      if (redirectUrl) {
        if (tab) tab.location.href = redirectUrl
        else window.open(redirectUrl, '_blank', 'noopener,noreferrer')
        return
      }
      tab?.close()
      if (!res.ok || !data.connectionId) {
        // Trying again can't help when only admins may connect for the workspace, or someone already did.
        if ((res.status === 403 || res.status === 409) && typeof data.error === 'string') toast.error(data.error)
        return settle('failed')
      }
      settle(null)
      setConnected((current) => new Set([...current, resolved]))
      notifyIntegrationsChanged()
    } catch {
      tab?.close()
      settle('failed')
    }
  }, [account])

  const prepare = useCallback((serviceName: string, slug?: string) => {
    if (!enabled) return
    setActive(true)
    void lookUpIntegration(serviceName, slug)
  }, [enabled])

  return useMemo(() => {
    void logosVersion
    const resolve = connectorSlug
    return {
      prepare,
      connect,
      openExternalUrl,
      openEmailDraft,
      getLogoUrl: (name, slug) => getIntegrationLogoUrl(resolve(name, slug) ?? ''),
      isMonochromeLogo: (name, slug) => MONOCHROME_CONNECTOR_LOGOS.has(resolve(name, slug) ?? ''),
      isConnected: (name, slug) => connected.has(resolve(name, slug) ?? ''),
      connectProgress: (name, slug) => attempts[resolve(name, slug) ?? '']?.state ?? null,
      canConnect: (name, slug) => enabled && Boolean(resolve(name, slug)),
    }
  }, [attempts, connect, connected, enabled, logosVersion, prepare])
}

/** Gives every reply in the app the same connection state, logos and Connect button. */
export function ConnectorActionsProvider({ children }: { children: ReactNode }) {
  const { capabilities } = useOverlayCapabilities()
  return <MarkdownConnectorActionsContext.Provider value={useConnectorActions(capabilities.integrations)}>{children}</MarkdownConnectorActionsContext.Provider>
}

/**
 * Around a conversation. In one others can read, agents use only the workspace's accounts (`workspaceToolsOnly`), so its
 * connect cards do too. The person's own connections stay for what they do themselves, such as opening a draft in Gmail.
 */
export function RoomConnectorActions({ shared, children }: { shared: boolean; children: ReactNode }) {
  const { capabilities } = useOverlayCapabilities()
  const own = useMarkdownConnectorActions()
  const workspace = useConnectorActions(capabilities.integrations, 'workspace')
  const value = useMemo(() => shared && own ? { ...own, workspace } : own, [own, shared, workspace])
  return <MarkdownConnectorActionsContext.Provider value={value}>{children}</MarkdownConnectorActionsContext.Provider>
}
