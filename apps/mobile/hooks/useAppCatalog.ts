import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useFocusEffect } from 'expo-router'
import * as WebBrowser from 'expo-web-browser'
import type { IntegrationSummary } from '@overlay/app-core'
import { CONNECTOR_CATEGORIES } from '@overlay/app-core/extensions'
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

/** Signs in to an app in the browser. True once `isConnected` says so. */
async function signIn(providerKey: string, options: IntegrationRequestScope, isConnected: () => Promise<boolean>, wanted: () => boolean): Promise<boolean> {
  const result = await connectIntegration(providerKey, options)
  if (result.redirectUrl) await WebBrowser.openAuthSessionAsync(result.redirectUrl, RETURN_URL)
  // The provider can settle a moment after its page closes.
  for (let attempt = 0; attempt < 4 && wanted(); attempt += 1) {
    if (await isConnected()) return true
    await new Promise(resolve => setTimeout(resolve, 1500))
  }
  return false
}

/** The kinds of app to browse, without the general lists the web's front page has. */
export const APP_KINDS = CONNECTOR_CATEGORIES.filter(category => category.id !== 'new')

/**
 * Every app Overlay can connect: the connected ones first, then the catalog, or what matches `query` in all of it.
 * `kind` keeps one group of `APP_KINDS`.
 */
export function useAppCatalog(scope: IntegrationRequestScope, query: string, kind: string | null = null) {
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

  // A group can name apps the first page didn't bring.
  const keys = APP_KINDS.find(category => category.id === kind)?.keys
  const [ready, setReady] = useState<ReadonlySet<string>>(new Set())
  const knownRef = useRef(known)
  useEffect(() => { knownRef.current = known }, [known])
  useEffect(() => {
    if (!keys || !kind || !catalogReady) return
    const slugs = new Set([...knownRef.current.values()].map(item => item.slug))
    void Promise.allSettled(keys.filter(key => !slugs.has(key)).map(key => find(key)))
      .then(() => { if (mounted.current) setReady(previous => new Set(previous).add(kind)) })
  }, [catalogReady, find, keys, kind])

  const apps = useMemo(() => {
    // Until it's known what is connected, every app would say "Connect" and then move under your finger.
    if (!connected) return []
    const text = words.toLowerCase()
    const all = [...known.values()].filter(item => !text || `${item.name} ${item.slug} ${item.description}`.toLowerCase().includes(text))
    const linked = (item: IntegrationSummary) => connected.has(item.providerKey) || connected.has(item.slug)
    const named = (item: IntegrationSummary) => Boolean(text && item.name.toLowerCase().startsWith(text))
    if (keys && !text) {
      return keys.flatMap(key => all.find(item => item.slug === key) ?? []).map(item => ({ item, connected: linked(item), rank: 0 }))
    }
    return all
      .map(item => ({ item, connected: linked(item), rank: (linked(item) ? 0 : 2) + (named(item) ? 0 : 1) }))
      .sort((a, b) => a.rank - b.rank)
  }, [connected, keys, known, words])

  /** Signs in to the app in the browser. True once it is connected. */
  const connect = async (item: IntegrationSummary): Promise<boolean> => {
    setBusy(item.providerKey)
    try {
      return await signIn(item.providerKey, { workspaceId, scope: view }, async () => (await loadConnected()).has(item.providerKey), () => mounted.current)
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
    loading: !apps.length && !failed && (!connected || !catalogReady || (Boolean(words) ? searched !== words : Boolean(kind) && !ready.has(kind!))),
    failed: failed && !apps.length,
    reload,
  }
}

/** Whether the workspace has its own account of an app you connected, and turning that on and off. `providerKey` null skips it. */
export function useWorkspaceApp(workspaceId: string, providerKey: string | null) {
  const [state, setState] = useState<{ key: string; on: boolean; canTurnOff: boolean } | null>(null)
  const [busy, setBusy] = useState(false)
  const wanted = useRef<string | null>(null)
  const load = useCallback(async (key: string): Promise<boolean> => {
    const result = await listIntegrationItems({ workspaceId, scope: 'workspace' })
    const on = result.connected.includes(key)
    if (wanted.current === key) setState({ key, on, canTurnOff: Boolean(result.workspaceConnectors?.some(item => item.providerKey === key && item.canDisconnect)) })
    return on
  }, [workspaceId])
  useEffect(() => {
    wanted.current = providerKey
    if (providerKey) void load(providerKey).catch(() => undefined)
    return () => { wanted.current = null }
  }, [load, providerKey])
  const change = async (on: boolean): Promise<void> => {
    if (!providerKey) return
    setBusy(true)
    try {
      if (on) await signIn(providerKey, { workspaceId, scope: 'workspace' }, () => load(providerKey), () => wanted.current === providerKey)
      else {
        await disconnectIntegration(providerKey, { workspaceId, scope: 'workspace' })
        await load(providerKey)
      }
    } finally {
      setBusy(false)
    }
  }
  return { state: state?.key === providerKey ? state : null, busy, change }
}
