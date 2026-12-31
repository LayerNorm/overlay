'use client'

import { useState } from 'react'
import { Check, Loader2, Plus } from 'lucide-react'
import { Button, Input, Popover, PopoverContent, PopoverTrigger } from '@overlay/ui/primitives'
import type { PanelScope } from '@/shared/workspaces/panel-scope'
import { AppLogo } from '../onboarding-logos'
import { useAppCatalog, type AppConnections, type SetupApp } from '../useAppConnections'
import { PILL, StoryActions, StoryDone } from './StoryList'
import { listNames } from './story-content'
import styles from './story.module.css'

/** Connecting apps: five common ones and a plus that opens every other one, so the grid is always even. */
export function StoryApps({ apps, connections, workspaceId, scope, onAnswer }: {
  apps: readonly SetupApp[]
  connections: AppConnections
  workspaceId: string
  scope: PanelScope
  /** The names of what is connected; empty when skipped. */
  onAnswer(names: string[]): void
}) {
  const { connected, connecting, error, connect } = connections
  // Names of apps connected from the menu, which the tiles do not know.
  const [others, setOthers] = useState<Record<string, string>>({})
  const has = (key: string) => connected instanceof Set && connected.has(key)
  const extra = Object.keys(others).filter(has).map((key) => others[key]!)
  const names = [...apps.filter((app) => has(app.key)).map((app) => app.name), ...extra]
  const add = (app: SetupApp) => {
    if (!apps.some((tile) => tile.key === app.key)) setOthers((now) => ({ ...now, [app.key]: app.name }))
    void connect(app)
  }
  return <div className={styles.panel}>
    <div className={styles.apps}>
      {apps.map((app, index) => <div key={app.key} className={styles.app} style={{ animationDelay: `${index * 60}ms` }}>
        <span className={styles.appIcon}><AppLogo slug={app.key} /></span>
        <b>{app.name}</b>
        {has(app.key) ? <StoryDone>Connected</StoryDone> : <Button variant="secondary" size="sm" className={PILL} aria-label={`Connect ${app.name}`} disabled={!connected || Boolean(connecting)} onClick={() => add(app)}>
          {connecting === app.key ? <Loader2 className="size-3.5 animate-spin motion-reduce:animate-none" /> : null}Connect
        </Button>}
      </div>)}
      <MoreApps workspaceId={workspaceId} scope={scope} hidden={apps} has={has} connecting={connecting} disabled={!connected} extra={extra} onConnect={add} />
    </div>
    {connected === false ? <p role="status" className="text-right text-xs text-muted-foreground">App connections aren’t available right now.</p> : null}
    {error ? <p role="alert" className="text-right text-xs text-destructive">{error}</p> : null}
    <StoryActions>
      <Button variant={names.length ? 'primary' : 'ghost'} size="sm" className={PILL} disabled={Boolean(connecting)} onClick={() => onAnswer(names)}>{names.length ? 'Continue' : 'Skip for now'}</Button>
    </StoryActions>
  </div>
}

function MoreApps({ workspaceId, scope, hidden, has, connecting, disabled, extra, onConnect }: {
  workspaceId: string
  scope: PanelScope
  hidden: readonly SetupApp[]
  has(key: string): boolean
  connecting: string | null
  disabled: boolean
  extra: string[]
  onConnect(app: SetupApp): void
}) {
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const { apps, loading, failed } = useAppCatalog({ workspaceId, scope, query, enabled: open })
  // Without a search the menu leaves out what the tiles already show.
  const shown = query.trim() ? apps : apps.filter((app) => !hidden.some((tile) => tile.key === app.key))
  return <Popover open={open} onOpenChange={setOpen}>
    <PopoverTrigger asChild>
      <Button variant="ghost" disabled={disabled} className={`${styles.app} h-auto whitespace-normal text-foreground`} style={{ animationDelay: '300ms' }}>
        <span className={`${styles.appIcon} ${styles.appPlus}`}><Plus size={16} /></span>
        <b>More apps</b>
        <span className={styles.appNote}>{extra.length ? <><Check size={14} className="shrink-0" /><span className="truncate">{listNames(extra)}</span></> : 'Search all apps'}</span>
      </Button>
    </PopoverTrigger>
    <PopoverContent align="end" aria-label="More apps" className="flex max-h-[min(400px,var(--radix-popover-content-available-height))] w-[min(340px,calc(100vw-24px))] flex-col p-2">
      <Input autoFocus className="shrink-0" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search apps" aria-label="Search apps" autoComplete="off" />
      <ul className="mt-1.5 min-h-0 flex-1 overflow-y-auto" aria-busy={loading}>
        {shown.map((app) => <li key={app.key} className="flex items-center gap-3 rounded-lg px-2 py-1.5">
          <span className="size-8 shrink-0 overflow-hidden rounded-[9px] border border-(--border)"><AppLogo slug={app.key} logoUrl={app.logoUrl} size={18} /></span>
          <span className="min-w-0 flex-1 truncate text-[13px] font-medium">{app.name}</span>
          {has(app.key) ? <StoryDone>Connected</StoryDone>
            : <Button variant="secondary" size="sm" className={PILL} aria-label={`Connect ${app.name}`} disabled={Boolean(connecting)} onClick={() => onConnect(app)}>{connecting === app.key ? <Loader2 className="size-3.5 animate-spin motion-reduce:animate-none" /> : null}Connect</Button>}
        </li>)}
      </ul>
      {shown.length ? null : <p role="status" className="px-2 py-6 text-center text-[13px] text-muted-foreground">{loading ? 'Loading apps…' : failed ? 'Apps could not be loaded. Close this and try again.' : 'No apps match that.'}</p>}
    </PopoverContent>
  </Popover>
}
