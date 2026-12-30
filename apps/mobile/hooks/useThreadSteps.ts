import { useEffect, useMemo, useRef, useState } from 'react'
import { threadActivity, type ActivityMessage, type ThreadActivity } from '../../../src/shared/agents/thread-steps'
import { transcriptPageMessages } from '../../../src/shared/chat/transcript-limits'
import { useNativeDataReady } from '../contexts/ConvexAuthProvider'
import { api, type Id } from '../services/convexClient'
import { watchMessageWindow, type MessageWindowHandle } from '../services/messageWindow'

type State = { key: string; messages: ActivityMessage[]; hasOlder: boolean; loadingOlder: boolean; failed: boolean }

/** An agent thread's plans and changed files, live. `activity` is undefined until the newest part has loaded. */
export function useThreadSteps(workspaceId: string, conversationId: string | undefined): {
  activity: ThreadActivity | undefined
  failed: boolean
  hasOlder: boolean
  loadingOlder: boolean
  loadOlder: () => void
} {
  const ready = useNativeDataReady()
  const key = ready && conversationId ? `${workspaceId}:${conversationId}` : ''
  const [state, setState] = useState<State | null>(null)
  const window = useRef<MessageWindowHandle | null>(null)
  useEffect(() => {
    if (!key || !conversationId) return
    let active = true
    let opened: MessageWindowHandle | null = null
    const fail = () => { if (active) setState({ key, messages: [], hasOlder: false, loadingOlder: false, failed: true }) }
    const args = { workspaceId, conversationId: conversationId as Id<'conversations'> }
    try {
      opened = watchMessageWindow({
        query: api.collaboration.rooms.activityPage,
        args,
        pageSize: transcriptPageMessages('ai'),
        // Plans and tool calls are saved as they happen, so there is no live text to follow.
        replies: { query: api.collaboration.rooms.activePublicStreams, args, generatingId: () => null },
        onChange: (view) => {
          if (!active || (view.loadingFirst && !view.failed)) return
          setState({
            key, failed: view.failed, hasOlder: view.hasOlder, loadingOlder: view.loadingOlder,
            messages: view.rows.map(({ message }) => message as ActivityMessage).reverse(),
          })
        },
        onError: fail,
      })
      window.current = opened
    } catch {
      void Promise.resolve().then(fail)
    }
    return () => { active = false; opened?.stop(); if (window.current === opened) window.current = null }
  }, [conversationId, key, workspaceId])
  const current = state && state.key === key ? state : null
  const activity = useMemo(() => current && !current.failed ? threadActivity(current.messages) : undefined, [current])
  return {
    activity,
    failed: current?.failed ?? false,
    hasOlder: current?.hasOlder ?? false,
    loadingOlder: current?.loadingOlder ?? false,
    loadOlder: () => window.current?.loadOlder(),
  }
}
