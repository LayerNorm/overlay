/** The web composer and terminal use the same direct message envelope. */
export function humanThreadMessage(input: {
  conversationId: string
  content: string
  memoryEnabled: boolean
  mentionedPrincipalIds: string[]
  turnId?: string
  clientNonce?: string
}) {
  return {
    ...input,
    turnId: input.turnId ?? `human_${crypto.randomUUID()}`,
    clientNonce: input.clientNonce ?? crypto.randomUUID(),
    role: 'user' as const,
    mode: 'act' as const,
    contentType: 'text' as const,
  }
}

export function agentReplyTurnId(messageId: string, agentId: string) {
  return `agent_${messageId}_${agentId}`
}
