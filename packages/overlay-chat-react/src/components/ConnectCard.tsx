'use client'

import { useEffect, useState } from 'react'
import { Check, Loader2 } from 'lucide-react'
import { CONNECT_LINK_TTL_MS } from '@overlay/chat-core/connect-cards'
import { ExtensionCatalogLogoTile } from '@overlay/modules-react/extensions'
import { Button } from '@overlay/ui/primitives'
import type { GeneratedUiConnectorActions } from './GeneratedUiCard'
import { useReplyTime } from './markdown/connector-actions-context'

/** True once a link handed out at `since` has stopped working, turning over while the card is on screen. */
function useLinkExpired(since: number | undefined): boolean {
  const [now, setNow] = useState(() => Date.now())
  const left = since === undefined ? 0 : since + CONNECT_LINK_TTL_MS - now
  useEffect(() => {
    if (left <= 0) return
    const timer = window.setTimeout(() => setNow(Date.now()), left + 50)
    return () => window.clearTimeout(timer)
  }, [left])
  return since !== undefined && left <= 0
}

type ConnectState = 'idle' | 'connecting' | 'failed' | 'expired' | 'connected'

function connectDetail(state: ConnectState, canConnect: boolean, description?: string, workspace = false): string {
  switch (state) {
    case 'connected': return workspace ? 'Ready for everyone in the workspace' : 'Ready to use'
    case 'connecting': return 'Finish in the tab that opened'
    case 'failed': return 'Could not connect. Try again.'
    case 'expired': return canConnect ? 'This link expired' : 'This link expired. Ask for a new one.'
    case 'idle': return description || 'Sign in to use it in Overlay'
  }
}

const CONNECT_LABELS = { idle: 'Connect', connecting: 'Open again', failed: 'Try again', expired: 'Get new link' } as const

function ConnectAction({ state, href, onConnect }: { state: ConnectState; href?: string; onConnect?: () => void }) {
  if (state === 'connected') {
    return (
      <span className="inline-flex h-9 shrink-0 items-center gap-1.5 text-[13px] font-medium text-(--muted)">
        <Check size={14} strokeWidth={1.75} aria-hidden="true" />
        Connected
      </span>
    )
  }
  if (onConnect) {
    return (
      <Button type="button" variant={state === 'connecting' ? 'secondary' : 'primary'} className="h-9 shrink-0 gap-2 rounded-full px-4 text-[13px]" onClick={onConnect}>
        {state === 'connecting' ? <Loader2 size={14} className="animate-spin motion-reduce:animate-none" aria-hidden="true" /> : null}
        {CONNECT_LABELS[state]}
      </Button>
    )
  }
  if (!href || state === 'expired') return null
  return (
    <Button asChild variant="primary" className="h-9 shrink-0 rounded-full px-4 text-[13px] no-underline">
      <a href={href} target="_blank" rel="noopener noreferrer">Connect</a>
    </Button>
  )
}

/** Connecting for the workspace shares the account, so the card says that instead of what the app is for. */
function workspaceDescription(ownConnected: boolean): string {
  return ownConnected
    ? "Your own account isn't used in shared threads. Everyone can use the one you connect here."
    : 'Everyone in the workspace can use the account you connect here.'
}

/**
 * An app to connect, the same however the agent offered it: its logo, its name, and one button that turns into Connected.
 * In a thread others can read it is about the workspace's account, because that is the only one the agent can use there.
 * Built from spans because a link in a reply puts it inside a paragraph.
 */
export function ConnectCard({ serviceName, slug, href, description, connected = false, readOnly = false, actions = {} }: {
  serviceName: string
  slug?: string
  /** The sign-in link the agent handed out, used only when Overlay cannot make a new one for this app. */
  href?: string
  description?: string
  connected?: boolean
  readOnly?: boolean
  actions?: GeneratedUiConnectorActions
}) {
  const { workspace } = actions
  const account = workspace ?? actions
  const { prepare: prepareOwn } = actions
  const { prepare, connect } = account
  useEffect(() => {
    prepareOwn?.(serviceName, slug)
    if (prepare !== prepareOwn) prepare?.(serviceName, slug)
  }, [prepare, prepareOwn, serviceName, slug])
  const canConnect = Boolean(connect && (account.canConnect?.(serviceName, slug) ?? true))
  // Connecting for the workspace makes its own link, so an old reply still says who will share the account.
  const linkExpired = useLinkExpired(useReplyTime()) && Boolean(href) && !(workspace && canConnect)
  const state: ConnectState = (connected && !workspace) || account.isConnected?.(serviceName, slug) ? 'connected'
    : account.connectProgress?.(serviceName, slug) ?? (linkExpired ? 'expired' : 'idle')
  const about = workspace ? workspaceDescription(actions.isConnected?.(serviceName, slug) ?? false) : description

  return (
    <span data-slot="connect-card" data-state={state} data-account={workspace ? 'workspace' : 'own'}
      className="message-appear my-1 flex w-full max-w-[min(100%,30rem)] items-center gap-3 rounded-[22px] bg-(--soft-group) py-3 pr-4 pl-3.5 align-top font-normal">
      <ExtensionCatalogLogoTile name={serviceName}
        logo={{ kind: 'image', src: actions.getLogoUrl?.(serviceName, slug), invertInDark: actions.isMonochromeLogo?.(serviceName, slug) }} />
      <span className="min-w-0 flex-1">
        <span className="block truncate text-sm leading-5 font-medium text-(--foreground)">{workspace ? `${serviceName} for this workspace` : serviceName}</span>
        <span role="status" className="line-clamp-2 text-[13px] leading-[18px] text-(--muted)">{connectDetail(state, canConnect, about, Boolean(workspace))}</span>
      </span>
      {readOnly && state !== 'connected' ? null
        : <ConnectAction state={state} href={href} onConnect={canConnect ? () => void connect?.(serviceName, slug) : undefined} />}
    </span>
  )
}
