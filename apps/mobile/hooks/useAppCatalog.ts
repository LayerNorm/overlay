import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useFocusEffect } from 'expo-router'
import * as WebBrowser from 'expo-web-browser'
import type { IntegrationSummary } from '@overlay/app-core'
import {
  connectIntegration,
  disconnectIntegration,
  listIntegrationItems,
  searchIntegrations,
  type IntegrationRequestScope,
} from '../services/integrationsService'

/** Any overlay:// link ends the sign-in session. The provider's last page never opens it, so it ends when the person taps Done. */
const RETURN_URL = 'overlay://extensions'
const byKey = (items: readonly IntegrationSummary[]) => items.map(item => [item.providerKey, item] as const)

/** Every app Overlay can connect: the connected ones first, then the catalog, or what matches `query` in all of it. */
export function useAppCatalog(scope: IntegrationRequestScope, query: string) {
  const { workspaceId, scope: view } = scope
  const [known, setKnown] = useState<ReadonlyMap<string, IntegrationSummary>>(new Map())
  const [connected, setConnected] = useState<ReadonlySet<string> | null>(null)
  const [removable, setRemovable] = useState<ReadonlySet<string>>(new Set())
  const [catalogReady, setCatalogReady] = useState(false)
  const [searched, setSearched] = useState('')
  const [failed, setFailed] = useState(false)
  const [busy, setBusy] = useState<string | null>(null)
  const mounted = useRef(true)
  useEffect(() => {
    mounted.current = true
    return () => { mounted.current = false }
  }, [])
  const words = query.trim()

  const loadConnected = useCallback(async () => {
    const result = await listIntegrationItems({ workspaceId, scope: view })
    const keys = new Set(result.connected)
    if (!mounted.current) return keys
    setConnected(keys)
    setRemovable(new Set(result.workspaceConnectors?.filter(item => item.canDisconnect).map(item => item.providerKey)))
    setKnown(previous => new Map([...previous, ...byKey(result.items ?? [])]))
    return keys
  }, [view, workspaceId])

  const find = useCallback(async (text: string) => {
    const result = await searchIntegrations(text, { workspaceId, scope: view })
    if (mounted.current) setKnown(previous => new Map([...previous, ...byKey(result.items)]))
  }, [view, workspaceId])

  const reload = useCallback(async () => {
    setFailed(false)
    const results = await Promise.allSettled([loadConnected(), find('')])
    if (!mounted.current) return
    if (results.some(result => result.status === 'rejected')) setFailed(true)
    else setCatalogReady(true)
  }, [find, loadConnected])
  useFocusEffect(useCallback(() => { void reload() }, [reload]))

  useEffect(() => {
    if (!words) return
    let current = true
    const timer = setTimeout(() => {
      // The apps already here still filter when the wider search fails.
      void find(words).catch(() => {}).finally(() => { if (current) setSearched(words) })
    }, 250)
    return () => { current = false; clearTimeout(timer) }
  }, [find, words])

  const apps = useMemo(() => {
    const text = words.toLowerCase()
    const all = [...known.values()].filter(item => !text || `${item.name} ${item.slug} ${item.description}`.toLowerCase().includes(text))
    const linked = (item: IntegrationSummary) => Boolean(connected?.has(item.providerKey) || connected?.has(item.slug))
    const named = (item: IntegrationSummary) => Boolean(text && item.name.toLowerCase().startsWith(text))
    return all
      .map(item => ({ item, connected: linked(item), rank: (linked(item) ? 0 : 2) + (named(item) ? 0 : 1) }))
      .sort((a, b) => a.rank - b.rank)
  }, [connected, known, words])

  /** Signs in to the app in the browser. True once it is connected. */
  const connect = async (item: IntegrationSummary): Promise<boolean> => {
    setBusy(item.providerKey)
    try {
      const result = await connectIntegration(item.providerKey, { workspaceId, scope: view })
      if (result.redirectUrl) await WebBrowser.openAuthSessionAsync(result.redirectUrl, RETURN_URL)
      // The provider can settle a moment after its page closes.
      for (let attempt = 0; attempt < 4 && mounted.current; attempt += 1) {
        if ((await loadConnected()).has(item.providerKey)) return true
        await new Promise(resolve => setTimeout(resolve, 1500))
      }
      return false
    } finally {
      if (mounted.current) setBusy(null)
    }
  }
  const disconnect = async (item: IntegrationSummary): Promise<void> => {
    setBusy(item.providerKey)
    try {
      await disconnectIntegration(item.providerKey, { workspaceId, scope: view })
      await loadConnected()
    } finally {
      if (mounted.current) setBusy(null)
    }
  }

  return {
    apps,
    busy,
    connect,
    disconnect,
    canDisconnect: (item: IntegrationSummary) => item.capabilities?.supportsDisconnect !== false && (view === 'personal' || removable.has(item.providerKey)),
    /** Nothing to show yet, or the wider search is still running with no match so far. */
    loading: !apps.length && !failed && (!catalogReady || (Boolean(words) && searched !== words)),
    failed: failed && !apps.length,
    reload,
  }
}
