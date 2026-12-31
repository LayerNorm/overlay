'use client'

import { Check } from 'lucide-react'
import { Button } from '@overlay/ui/primitives'
import { ONBOARDING_TOOL_LABELS, type OnboardingSession } from '@/shared/onboarding/session'
import { AppLogo } from './onboarding-logos'
import { OnboardingSubscriptions } from './OnboardingSubscriptions'
import { useAppConnections } from './useAppConnections'

export type ToolSlug = keyof typeof ONBOARDING_TOOL_LABELS

const APPS: { slug: ToolSlug; detail: string; technical?: boolean }[] = [
  { slug: 'gmail', detail: 'Email and follow-ups' },
  { slug: 'googlecalendar', detail: 'Meetings and availability' },
  { slug: 'slack', detail: 'Team conversations' },
  { slug: 'notion', detail: 'Docs and projects' },
  { slug: 'github', detail: 'Code and issues', technical: true },
]

export function OnboardingTools({ session, disabled, onContinue }: {
  session: OnboardingSession
  disabled: boolean
  onContinue(result: { tools: ToolSlug[]; agentIds: string[] }): void
}) {
  const { connected: apps, connecting, error, connect } = useAppConnections({ workspaceId: session.workspaceId, scope: 'personal' })
  const technical = /engineer|code|software/i.test(`${session.profile.about} ${session.profile.daily}`)
  const visibleApps = APPS.filter((app) => !app.technical || technical)
  const connectedApps = apps instanceof Set ? visibleApps.filter((app) => apps.has(app.slug)).map((app) => app.slug) : []
  const anyConnected = connectedApps.length > 0
  const nothingAvailable = !(apps instanceof Set)
  if (apps === null) return <div><OnboardingSubscriptions disabled={disabled} /><p className="text-[13px] text-muted-foreground">Checking other connections...</p></div>
  return (
    <div>
      <OnboardingSubscriptions disabled={disabled} />
      {nothingAvailable ? <p className="text-[13px] text-muted-foreground">App connections aren&apos;t available on this deployment.</p> : null}
      {apps instanceof Set ? <>
        <ToolRows rows={visibleApps.map((app) => ({ id: app.slug, name: ONBOARDING_TOOL_LABELS[app.slug], detail: app.detail, connected: apps.has(app.slug), busy: connecting === app.slug, onConnect: () => { void connect({ key: app.slug, name: ONBOARDING_TOOL_LABELS[app.slug] }) } }))} disabled={disabled || Boolean(connecting)} />
      </> : null}
      {error ? <p role="alert" className="mt-2 text-xs text-destructive">{error}</p> : null}
      <Button variant={anyConnected || nothingAvailable ? 'primary' : 'ghost'} size="sm" className="mt-3.5" disabled={disabled} onClick={() => onContinue({ tools: connectedApps, agentIds: [] })}>
        {anyConnected || nothingAvailable ? 'Continue' : 'Not now'}
      </Button>
    </div>
  )
}

type ToolRow = { id: string; name: string; detail: string; connected: boolean; busy: boolean; onConnect(): void }

function ToolRows({ rows, disabled }: { rows: ToolRow[]; disabled: boolean }) {
  return (
    <div className="divide-y divide-(--border) overflow-hidden rounded-xl border border-(--border) bg-(--surface-elevated)">
      {rows.map((row) => (
        <div key={row.id} className="flex items-center gap-3 px-3.5 py-2.5">
          <span className="grid size-7 shrink-0 place-items-center rounded-lg overflow-hidden border border-(--border) dark:border-transparent">
            <AppLogo slug={row.id} size={16} />
          </span>
          <span className="min-w-0 flex-1">
            <span className="block text-[13px] font-medium">{row.name}</span>
            <span className="block text-xs text-muted-foreground">{row.detail}</span>
          </span>
          {row.connected
            ? <span className="inline-flex items-center gap-1.5 text-xs text-muted-foreground"><Check className="size-3.5" aria-hidden />Connected</span>
            : <Button variant="secondary" size="xs" className="h-7 px-2.5" disabled={disabled || row.busy} onClick={row.onConnect}>{row.busy ? 'Opening…' : 'Connect'}</Button>}
        </div>
      ))}
    </div>
  )
}
