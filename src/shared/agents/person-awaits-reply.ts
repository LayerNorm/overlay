import { isAutomationRunTurnId } from '@/shared/automations/run-identity'

/**
 * Whether a person will read this turn's reply and can answer it. Automation runs post as the person but nobody is
 * waiting, and work another agent asked for goes back to that agent. A task's run counts: its owner reviews it.
 */
export function personAwaitsReply(
  trigger: { authorKind?: string; turnId: string } | undefined,
  isChildRun: boolean,
): boolean {
  return !isChildRun && trigger?.authorKind === 'human' && !isAutomationRunTurnId(trigger.turnId)
}
