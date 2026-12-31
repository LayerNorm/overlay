'use client'

import { useCallback, useEffect, useState } from 'react'
import type { ConnectedIntegrationsResponse, IntegrationSearchResponse } from '@overlay/app-core'
import { useOverlayCapabilities } from '@/components/providers/CapabilitiesProvider'
import { usePendingConnection } from '@/features/integrations/hooks/use-pending-connection'
import { overlayAppClient } from '@/shared/app/overlay-app-client'
import { rememberIntegrationAttempt, subscribeIntegrationsChanged } from '@/shared/integrations/integrations-events'
import { safeHttpUrl } from '@/shared/security/safe-url'
import type { PanelScope } from '@/shared/workspaces/panel-scope'

/** An app setup can connect: its connector key and the name people know it by. */
export type SetupApp = { key: string; name: string; logoUrl?: string | null }

const inWorkspace = (workspaceId: string): RequestInit => ({ headers: { 'x-overlay-workspace-id': workspaceId }, cache: 'no-store' })
const viewOf = (scope: PanelScope) => (scope === 'workspace' ? { view: 'workspace' as const } : {})

/**
 * Which apps are connected here and how to connect one, the same flow as Extensions. `workspace` connects the account
 * everyone in the workspace uses; `personal` only this person's. `connected` is null while checking and false when this
 * deployment cannot connect apps.
 */
export function useAppConnections({ workspaceId, scope }: { workspaceId: string; scope: PanelScope }) {
  const { capabilities } = useOverlayCapabilities()
  const place = `${workspaceId}:${scope}`
  const [loaded, setLoaded] = useState<{ place: string; keys: ReadonlySet<string> | false } | null>(null)
  const [connecting, setConnecting] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const connected = !capabilities.integrations ? false : loaded?.place === place ? loaded.keys : null
  const refresh = useCallback(async () => {
    const result = await overlayAppClient.integrations.get<ConnectedIntegrationsResponse>(viewOf(scope), inWorkspace(workspaceId))
    const keys = new Set(result.connected ?? [])
    setLoaded({ place, keys })
    return keys
  }, [place, scope, workspaceId])
  useEffect(() => {
    if (!capabilities.integrations || !workspaceId) return
    const reload = () => { void refresh().catch(() => setLoaded((now) => (now?.place === place && now.keys ? now : { place, keys: false }))) }
    reload()
    window.addEventListener('focus', reload)
    const unsubscribe = subscribeIntegrationsChanged(reload)
    return () => { window.removeEventListener('focus', reload); unsubscribe() }
  }, [capabilities.integrations, place, refresh, workspaceId])
  const [, setPending] = usePendingConnection({
    load: refresh,
    onConnected: () => {},
    onFailed: () => setError('That app could not be connected. Try again.'),
  })

  const connect = async ({ key, name }: SetupApp) => {
    const attemptId = window.crypto.randomUUID()
    const openTab = () => {
      const opened = window.open('about:blank', '_blank')
      rememberIntegrationAttempt(opened, attemptId)
      if (opened) opened.opener = null
      return opened
    }
    // Opened before any await, so the browser treats the sign-in page as the person's own click.
    let tab = openTab()
    setConnecting(key)
    setError(null)
    try {
      const response = await overlayAppClient.integrations.connectResponse({ action: 'connect', providerKey: key, ...(scope === 'workspace' ? { scope } : {}) }, inWorkspace(workspaceId))
      const result = await response.json()
      if (!response.ok) throw new Error(typeof result.error === 'string' ? result.error : `Could not connect ${name}.`)
      const url = safeHttpUrl(result.redirectUrl)
      if (url) {
        setPending({ providerKey: key, attemptId })
        tab ??= openTab()
        if (tab) tab.location.href = url
        else window.open(url, '_blank', 'noopener,noreferrer')
      } else {
        tab?.close()
        if (!result.connectionId) throw new Error('No connection setup URL was returned.')
      }
      await refresh()
    } catch (failure) {
      tab?.close()
      setError(failure instanceof Error ? failure.message : `Could not connect ${name}.`)
    } finally { setConnecting(null) }
  }
  return { connected, connecting, error, connect }
}
export type AppConnections = ReturnType<typeof useAppConnections>

/** Every app that can be connected, for the "More apps" menu. A search reaches the whole catalog, not only its first page. */
export function useAppCatalog({ workspaceId, scope, query, enabled }: { workspaceId: string; scope: PanelScope; query: string; enabled: boolean }) {
  const [result, setResult] = useState<{ query: string; apps: SetupApp[]; failed?: boolean } | null>(null)
  const q = query.trim()
  useEffect(() => {
    if (!enabled) return
    const abort = new AbortController()
    const timer = window.setTimeout(() => {
      overlayAppClient.integrations.get<IntegrationSearchResponse>({ action: 'search', limit: q ? 24 : 100, ...(q ? { q } : {}), ...viewOf(scope) }, { ...inWorkspace(workspaceId), signal: abort.signal })
        .then((page) => setResult({ query: q, apps: (page.items ?? []).map((item) => ({ key: item.providerKey, name: item.name, logoUrl: item.logoUrl })) }))
        .catch(() => { if (!abort.signal.aborted) setResult({ query: q, apps: [], failed: true }) })
    }, q ? 250 : 0)
    return () => { window.clearTimeout(timer); abort.abort() }
  }, [enabled, q, scope, workspaceId])
  return { apps: result?.apps ?? [], loading: enabled && result?.query !== q, failed: result?.failed === true }
}
