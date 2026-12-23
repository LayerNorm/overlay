import { toast } from '@overlay/ui/primitives'
import { overlayAppClient } from '@/shared/app/overlay-app-client'

/** Saves a change to an automation; says what went wrong and answers false when it could not. */
export async function patchAutomation(body: Parameters<typeof overlayAppClient.automations.update>[0], failure: string): Promise<boolean> {
  try {
    const result = await overlayAppClient.automations.update(body)
    if (result.success === false) throw new Error(result.error || failure)
    return true
  } catch (error) {
    toast.error(error instanceof Error && error.message ? error.message : failure)
    return false
  }
}
