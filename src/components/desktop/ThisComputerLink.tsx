'use client'

import { useEffect, useMemo, useRef } from 'react'
import dynamic from 'next/dynamic'
import { useConvex, useConvexAuth, useMutation } from 'convex/react'
import { api } from '../../../convex/_generated/api'
import { useAuth } from '@/contexts/AuthContext'
import { useWorkspace } from '@/contexts/WorkspaceContext'
import { useLiveAgentEnvironments } from '@/hooks/use-connections'
import { chromeBrowser } from '@/components/chrome/chrome-extension'
import { useChromeExtensionFrame } from '@/components/chrome/useChromeExtensionFrame'
import { overlayAppClient } from '@/shared/app/overlay-app-client'
import { COMPUTER_PAGE_REPORT_MS } from '@/shared/agents/your-computers'
import { useDesktopBridge } from './DesktopProvider'
import { connectThisComputer } from './this-computer'
import { shouldMoveConnection, threadMarks } from './this-computer-link'
import { useLocalThreadList, useLocalThreadPages } from './useLocalThreads'
import { useThisComputer } from './useThisComputer'

const RemoteThreadRunner = dynamic(() => import('@/features/chat/components/private-threads/RemoteThreadRunner')
  .then((module) => module.RemoteThreadRunner), { ssr: false })

const LocalAutomationRunner = dynamic(() => import('@/features/chat/components/private-threads/LocalAutomationRunner')
  .then((module) => module.LocalAutomationRunner), { ssr: false })

/** Someone passing through a workspace doesn't move the connection. */
const STAY_MS = 5_000
const RETRY_MS = 60_000
const MATCH_AGAIN_MS = 10 * 60_000
const NEWEST_MARKS = 10
const MOST_MARKS = 1_000
const COPY_BATCH = 100

/**
 * Keeps the person's computer right everywhere else they use Overlay (internal/develop/local-computer.md): connected to
 * the workspace on screen, known to be open so a browser can continue its threads, and with Chrome on it in one entry.
 */
export function ThisComputerLink() {
  const desktop = useDesktopBridge()
  const inSidePanel = useChromeExtensionFrame()
  const { activeWorkspaceId } = useWorkspace()
  const { user } = useAuth()
  const { isAuthenticated } = useConvexAuth()
  if (!activeWorkspaceId || !user || !isAuthenticated) return null
  if (desktop && desktop.info.surface !== 'panel') return <DesktopLink key={activeWorkspaceId} workspaceId={activeWorkspaceId} userId={user.id} />
  return inSidePanel ? <ChromeLink key={activeWorkspaceId} workspaceId={activeWorkspaceId} userId={user.id} /> : null
}

function DesktopLink({ workspaceId, userId }: { workspaceId: string; userId: string }) {
  const thisComputer = useThisComputer(workspaceId)
  const canRunRemote = useLocalThreadPages() !== null
  useConnectionHere(thisComputer, workspaceId, userId)
  useReportOpen(workspaceId, userId, canRunRemote ? thisComputer.environmentId : null)
  if (!canRunRemote || !thisComputer.environmentId) return null
  return (
    <>
      <RemoteThreadRunner workspaceId={workspaceId} environmentId={thisComputer.environmentId} />
      <LocalAutomationRunner key={thisComputer.environmentId} workspaceId={workspaceId} environmentId={thisComputer.environmentId} />
    </>
  )
}

/** Moves the app's connection to the workspace on screen when this computer was already connected there. */
function useConnectionHere(thisComputer: ReturnType<typeof useThisComputer>, workspaceId: string, userId: string) {
  const convex = useConvex()
  const platform = useDesktopBridge()?.info.platform
  const environments = useLiveAgentEnvironments()
  const { bridge, status, busy } = thisComputer
  const connectedTo = status?.environmentId ?? null
  const move = Boolean(bridge && status && platform && environments && !busy
    && shouldMoveConnection({ status, platform, userId, environments }))
  useEffect(() => {
    if (!move || !bridge || !connectedTo) return
    let live = true
    let working = false
    let failures = 0
    let nextAt = Date.now() + STAY_MS
    const here = () => live && document.visibilityState === 'visible' && document.hasFocus()
    const check = async () => {
      if (working || !here() || Date.now() < nextAt) return
      working = true
      try {
        await navigator.locks.request('overlay:this-computer', { ifAvailable: true }, async (lock) => {
          if (!lock || !await convex.query(api.agents.computers.canMoveConnection, { environmentId: connectedTo }) || !here()) return
          await connectThisComputer({ call: bridge.call.bind(bridge), api: overlayAppClient.agentEnvironments, workspaceId })
        })
        failures = 0
        nextAt = Date.now() + RETRY_MS
      } catch {
        nextAt = Date.now() + RETRY_MS * 2 ** Math.min(failures++, 4)
      } finally {
        working = false
      }
    }
    const timer = window.setInterval(() => void check(), 1_000)
    return () => {
      live = false
      window.clearInterval(timer)
    }
  }, [bridge, connectedTo, convex, move, workspaceId])
}

/** Says this page is open, and which synced threads are on this computer. */
function useReportOpen(workspaceId: string, userId: string, environmentId: string | null) {
  const { threads } = useLocalThreadList(workspaceId)
  const reportOpen = useMutation(api.agents.computers.reportOpen)
  const reportClosed = useMutation(api.agents.computers.reportClosed)
  const setComputer = useMutation(api.agents.remoteThreads.setComputer)
  const ids = useMemo(() => threads?.map(({ id }) => id) ?? null, [threads])
  const newest = useRef<string[]>([])
  useEffect(() => { newest.current = ids?.slice(0, NEWEST_MARKS) ?? [] }, [ids])
  const loaded = ids !== null
  useEffect(() => {
    if (!environmentId || !loaded) return
    // A server from before this page answers with an error; the next report tries again.
    const report = () => void threadMarks(userId, newest.current)
      .then((marks) => reportOpen({ workspaceId, environmentId, threadMarks: marks })).catch(() => undefined)
    const closed = () => void reportClosed({ workspaceId, environmentId }).catch(() => undefined)
    report()
    const timer = window.setInterval(report, COMPUTER_PAGE_REPORT_MS)
    window.addEventListener('pagehide', closed)
    return () => {
      window.clearInterval(timer)
      window.removeEventListener('pagehide', closed)
      closed()
    }
  }, [environmentId, loaded, reportClosed, reportOpen, userId, workspaceId])

  // Threads synced before this computer connected, or under its last connection.
  const known = useRef<{ environmentId: string; ids: Set<string> } | null>(null)
  useEffect(() => {
    if (!environmentId || !ids) return
    if (known.current?.environmentId !== environmentId) known.current = { environmentId, ids: new Set() }
    const told = known.current.ids
    const next = ids.filter((id) => !told.has(id))
    for (let index = 0; index < next.length; index += COPY_BATCH) {
      const batch = next.slice(index, index + COPY_BATCH)
      for (const id of batch) told.add(id)
      void setComputer({ workspaceId, environmentId, localThreadIds: batch }).catch(() => { for (const id of batch) told.delete(id) })
    }
  }, [environmentId, ids, setComputer, workspaceId])
}

/** In Chrome's side panel: tells which computer this browser is on, by the threads Overlay there shares with it. */
function ChromeLink({ workspaceId, userId }: { workspaceId: string; userId: string }) {
  const connected = useLocalThreadPages() !== null
  const { threads } = useLocalThreadList(workspaceId)
  const matchBrowser = useMutation(api.agents.computers.matchBrowser)
  const ids = useRef<string[]>([])
  useEffect(() => { ids.current = threads?.slice(0, MOST_MARKS).map(({ id }) => id) ?? [] }, [threads])
  const ready = connected && threads !== null
  useEffect(() => {
    if (!ready) return
    let live = true
    let timer = 0
    const match = async () => {
      let matched = false
      try {
        const { browser } = await chromeBrowser.status()
        if (browser.state === 'on' && browser.workspaceId === workspaceId) {
          matched = await matchBrowser({ workspaceId, environmentId: browser.environmentId, threadMarks: await threadMarks(userId, ids.current) })
        }
      } catch { /* Tried again below. */ }
      if (live) timer = window.setTimeout(() => void match(), matched ? MATCH_AGAIN_MS : RETRY_MS)
    }
    void match()
    return () => {
      live = false
      window.clearTimeout(timer)
    }
  }, [matchBrowser, ready, userId, workspaceId])
  return null
}
