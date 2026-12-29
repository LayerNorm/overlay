export type AgentEditSaveResult = 'saved' | 'cancelled' | 'failed'

export async function confirmComputerToolRemoval({
  shouldConfirm,
  confirm,
  revertToggle,
}: {
  shouldConfirm: boolean
  confirm(): Promise<boolean>
  revertToggle(): void
}): Promise<'confirmed' | 'cancelled'> {
  if (!shouldConfirm || await confirm()) return 'confirmed'
  revertToggle()
  return 'cancelled'
}

export function isAgentEditSaveFailure(result: AgentEditSaveResult): boolean {
  return result === 'failed'
}
