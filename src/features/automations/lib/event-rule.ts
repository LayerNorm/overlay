import { toast } from '@overlay/ui/primitives'
import type { AutomationSummary } from '@overlay/app-core'
import { overlayAppClient } from '@/shared/app/overlay-app-client'

export async function changeEventRule(rule: Pick<AutomationSummary, '_id' | 'updatedAt'>,
  change: { operation: 'edit' | 'pause' | 'resume' | 'delete'; name?: string; instructions?: string }) {
  const result = await overlayAppClient.automations.changeEvent({
    id: rule._id.slice('event:'.length), expectedUpdatedAt: rule.updatedAt, ...change,
  })
  if (result.warning) toast.warning(result.warning)
}
