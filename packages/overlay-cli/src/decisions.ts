import type { OverlayAppClient } from '@overlay/api-client'
import { CliError } from './stream'

type Chat = OverlayAppClient['conversations']
export type Question = (text: string) => Promise<string>

export async function respond(
  client: Chat,
  conversationId: string,
  ask: Question,
  expected?: string,
  signal?: AbortSignal,
  turnId?: string,
) {
  const { run } = await client.currentRun(conversationId, { signal }, turnId)
  if (
    !run ||
    (turnId && run.turnId !== turnId) ||
    run.conversationId !== conversationId ||
    (expected && run.id !== expected)
  )
    return false
  const base = { conversationId, agentRunId: run.id }
  if (run.status === 'waiting_for_approval' && run.approval?.requests.length) {
    const { token, requests } = run.approval
    const details = JSON.stringify(
      requests.map(({ toolName, input }) => ({ toolName, input })),
      null,
      2,
    )
    const answer = await ask(details + '\nAllow all listed actions? Type yes to approve or no to deny › ')
    if (answer !== 'yes' && answer !== 'no')
      throw new CliError('Approval left pending. Use overlay respond to decide.')
    if (signal?.aborted) return false
    const result = await client.submitRunApproval({ ...base, token, approved: answer === 'yes' })
    if (!result.success) throw new CliError('Approval was not accepted.')
    return true
  }
  if (run.status === 'waiting_for_input' && run.inputRequest) {
    const { question, token } = run.inputRequest
    const text = await ask(JSON.stringify(question) + '\nReply › ')
    if (!text.trim()) throw new CliError('Question left pending.')
    if (signal?.aborted) return false
    const result = await client.submitRunInput({ ...base, token, text })
    if (!result.success) throw new CliError('Reply was not accepted.')
    return true
  }
  return false
}
