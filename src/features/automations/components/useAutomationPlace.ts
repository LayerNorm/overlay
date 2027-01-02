'use client'

import { useState } from 'react'
import type { AutomationDetail } from '@overlay/app-core'
import { toast } from '@overlay/ui/primitives'
import { useLocalThreadOwner, useLocalThreadsBridge } from '@/components/desktop/useLocalThreads'
import { useNewWorkPlace } from '@/components/desktop/useNewAgentThread'
import { useThisComputer } from '@/components/desktop/useThisComputer'
import { useWorkspace } from '@/contexts/WorkspaceContext'
import { useAuth } from '@/contexts/AuthContext'
import { localAutomationThreadId } from '@/shared/agents/private-threads'
import { openSettings, UPGRADE_SETTINGS } from '@/shared/app/settings-location'
import { patchAutomation } from '../lib/patch-automation'

/** Where an automation runs, and moving it between this computer and the cloud. */
export function useAutomationPlace(automation: AutomationDetail | null) {
  const { activeWorkspaceId } = useWorkspace()
  const { user } = useAuth()
  const bridge = useLocalThreadsBridge()
  const owner = useLocalThreadOwner(activeWorkspaceId)
  const thisComputer = useThisComputer(activeWorkspaceId)
  const cloudNeedsPlan = useNewWorkPlace(activeWorkspaceId) === 'computer'
  const [busy, setBusy] = useState(false)
  const environmentId = automation?.localEnvironmentId ? automation.computer?.environmentId ?? null : null
  const here = Boolean(bridge && environmentId && environmentId === thisComputer.environmentId)
  // Only its owner's own computer, and never for one the workspace shares.
  const canMoveHere = Boolean(automation && bridge && thisComputer.bridge && automation.userId === user?.id && automation.scope !== 'workspace' && !here)

  const save = async (place: () => Promise<string | null>) => {
    if (!automation) return
    setBusy(true)
    try {
      await patchAutomation({ automationId: automation._id, localEnvironmentId: await place() }, 'Could not change where it runs.')
    } catch (error) {
      toast.error(error instanceof Error && error.message ? error.message : 'Could not change where it runs.')
    } finally {
      setBusy(false)
    }
  }
  return {
    /** It runs on the computer this page is open on. */
    here,
    name: here ? 'This computer' : automation?.computer?.name ?? 'A computer that was removed',
    busy,
    cloudNeedsPlan,
    moveHere: canMoveHere ? () => void save(async () => thisComputer.environmentId ?? (await thisComputer.connect()).id) : undefined,
    moveToCloud: () => { if (cloudNeedsPlan) openSettings(UPGRADE_SETTINGS); else void save(async () => null) },
    saveModel: (modelId: string) => {
      if (automation) void patchAutomation({ automationId: automation._id, modelId }, 'Could not save the model.')
    },
    /** Deletes its thread on this computer, with the automation. */
    forgetThread: async () => {
      if (here && bridge && owner && automation) {
        await bridge.call('localThreads.delete', { owner, threadId: localAutomationThreadId(automation._id) }).catch(() => undefined)
      }
    },
  }
}

export type AutomationPlace = ReturnType<typeof useAutomationPlace>
