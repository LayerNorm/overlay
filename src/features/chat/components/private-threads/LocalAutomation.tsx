'use client'

import { useEffect, useState, type ReactNode } from 'react'
import { Laptop } from 'lucide-react'
import type { AutomationDetail } from '@overlay/app-core'
import { getAutomationDisplayName } from '@overlay/app-core/automations'
import { AppScreenBody, AppScreenHeader, AppScreenShell } from '@overlay/modules-react/shell'
import { Button } from '@overlay/ui/primitives'
import { useLocalThreadOwner, useLocalThreadsBridge } from '@/components/desktop/useLocalThreads'
import { ChatRouteSkeleton } from '../ChatSkeletons'
import { ChatSurfaceEmptyState } from '../ChatSurfaceEmptyState'
import { ensureAutomationThread } from './local-automation-run'
import { OwnModelMenu } from './OwnModelMenu'
import { PrivateThreadExperience, type PrivateThreadPanel } from './PrivateThreadExperience'
import { useAgentDirectory } from '@/hooks/use-agent-directory'
import { localAutomationThreadId } from '@/shared/agents/private-threads'

const NOOP = () => {}
const NO_DRAFT = { dirty: false, permissionMode: 'ask' } as const

/**
 * An automation that runs on a computer (internal/develop/private-threads.md). There its page is its thread; anywhere
 * else the page has only its settings and runs, because what it said stays on that computer.
 */
export function LocalAutomation({ automation, place, onModel, headerActions, panel }: {
  automation: AutomationDetail
  place: { here: boolean; name: string; moveToCloud(): void }
  onModel(modelId: string): void
  headerActions: ReactNode
  panel?: PrivateThreadPanel
}) {
  const bridge = useLocalThreadsBridge()
  const workspaceId = automation.workspaceId ?? ''
  const owner = useLocalThreadOwner(workspaceId)
  const { agents } = useAgentDirectory()
  const agent = agents?.find((entry) => (automation.agentId ? entry.id === automation.agentId : entry.isDefault)) ?? null
  const agentId = agent?.id
  const title = getAutomationDisplayName(automation)
  const [state, setState] = useState<'loading' | 'ready' | 'failed'>('loading')
  const { here } = place

  useEffect(() => {
    if (!here || !bridge || !owner || !agentId || state !== 'loading') return
    let live = true
    ensureAutomationThread({ bridge, owner }, { id: automation._id, agentId })
      .then(() => { if (live) setState('ready') }, (error: unknown) => {
        console.error('An automation’s thread didn’t open on this computer.', error)
        if (live) setState('failed')
      })
    return () => { live = false }
  }, [agentId, automation._id, bridge, here, owner, state])

  if (here && state === 'ready' && agent && bridge) {
    const shown = automation.modelId && !automation.agentId ? { ...agent, modelId: automation.modelId } : agent
    return (
      <PrivateThreadExperience
        threadId={localAutomationThreadId(automation._id)}
        workspaceId={workspaceId}
        agent={shown}
        permissionDraft={NO_DRAFT}
        agentPanel={{ agent, panelOpen: false, onTogglePanel: NOOP }}
        panel={panel}
        surface={{
          subject: 'This automation',
          title,
          emptyTitle: title,
          greeting: '',
          leaveHref: '/app/automations',
          headerActions,
          onCloud: place.moveToCloud,
          ...(automation.agentId ? { controls: null }
            : { onModel, controls: <OwnModelMenu bridge={bridge} workspaceId={workspaceId} modelId={shown.modelId} request={{ onModel }} /> }),
        }}
      />
    )
  }
  if (here && state !== 'failed') return <ChatRouteSkeleton mode="automate" />
  return (
    <AppScreenShell contentClassName="flex min-h-0" {...panel} rightPanelOpen={Boolean(panel?.rightPanel)} rightPanelOverlayLabel="Automation details">
      <div className="flex min-h-0 w-full min-w-0 flex-1 flex-col">
        <AppScreenHeader title={title} actions={headerActions} />
        <AppScreenBody padding="none" maxWidth="none" scroll="hidden" className="flex min-h-0 flex-1 flex-col">
          {here ? (
            <ChatSurfaceEmptyState icon={Laptop} title="Couldn’t open its thread" description="Overlay on this computer didn’t answer."
              action={<Button type="button" variant="secondary" size="sm" onClick={() => setState('loading')}>Try again</Button>} />
          ) : automation.computer ? (
            <ChatSurfaceEmptyState icon={Laptop} title={`Runs on ${place.name}`} description="Open Overlay on that computer to read what it did." />
          ) : (
            <ChatSurfaceEmptyState icon={Laptop} title="Its computer was removed" description="Choose where it runs in its details to start it again." />
          )}
        </AppScreenBody>
      </div>
    </AppScreenShell>
  )
}
