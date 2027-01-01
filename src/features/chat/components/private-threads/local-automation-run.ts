import type { DesktopBridge } from '@overlay/desktop-bridge'
import type { LocalThreadOwner } from '@/components/desktop/useLocalThreads'
import { localAutomationThreadId } from '@/shared/agents/private-threads'
import type { PrivateTurnSettings } from './desktop-chat-transport'
import { pendingPrivateApprovals, pendingPrivateQuestions } from './private-thread-view'
import { retry, turnEnd } from './remote-turn'

/**
 * Runs an automation on this computer (internal/develop/private-threads.md, "Automations on a computer"): its
 * instructions are sent to its thread here, like a message typed there, and only how the run ended leaves the computer.
 */
export type LocalAutomation = { id: string; name: string; agentId: string; instructions: string }

export type LocalAutomationDeps = {
  bridge: DesktopBridge
  owner: LocalThreadOwner
  /** Takes the run, once. Null when there is nothing to run any more. */
  claim(): Promise<string | null>
  finish(runId: string, result: { error?: string; waiting?: boolean }): Promise<unknown>
}

const readThread = (deps: Pick<LocalAutomationDeps, 'bridge' | 'owner'>, threadId: string) =>
  deps.bridge.call('localThreads.get', { owner: deps.owner, threadId, page: {} }).catch(() => null)

/**
 * The automation's thread on this computer, started the first time. It tries again after a failure, because the desktop
 * app refuses a call while it is busy with others, as when a page has just opened.
 */
export async function ensureAutomationThread(
  deps: Pick<LocalAutomationDeps, 'bridge' | 'owner'>, automation: Pick<LocalAutomation, 'id' | 'agentId'>, wait?: number,
): Promise<string> {
  let threadId = ''
  let failure: unknown
  const started = await retry(async () => {
    try {
      threadId = await startAutomationThread(deps, automation)
    } catch (error) {
      failure = error
      throw error
    }
  }, wait)
  if (!started) throw failure
  return threadId
}

async function startAutomationThread(
  { bridge, owner }: Pick<LocalAutomationDeps, 'bridge' | 'owner'>, automation: Pick<LocalAutomation, 'id' | 'agentId'>,
): Promise<string> {
  const threadId = localAutomationThreadId(automation.id)
  if (await readThread({ bridge, owner }, threadId)) return threadId
  await bridge.call('localThreads.create', { owner, threadId, agentId: automation.agentId, folder: null }).catch(async (error: unknown) => {
    // Its page and its run may both start it.
    if (!await readThread({ bridge, owner }, threadId)) throw error
  })
  return threadId
}

/** Waits until nothing runs in the thread. Listens before it looks, so an end in between isn't missed. */
async function settled(deps: Pick<LocalAutomationDeps, 'bridge' | 'owner'>, threadId: string) {
  const end = turnEnd(deps.bridge, threadId)
  try {
    const page = await readThread(deps, threadId)
    return { page, error: page?.running ? await end.ended : undefined }
  } finally {
    end.cancel()
  }
}

/** Whether the thread's last reply stopped to ask its owner something. */
async function asksOwner(deps: Pick<LocalAutomationDeps, 'bridge' | 'owner'>, threadId: string): Promise<boolean> {
  const last = (await readThread(deps, threadId))?.messages.at(-1)
  return last?.role === 'assistant' && pendingPrivateApprovals(last as never).length + pendingPrivateQuestions(last as never).length > 0
}

async function report(deps: LocalAutomationDeps, runId: string, threadId: string, error: string | undefined) {
  const waiting = !error && await asksOwner(deps, threadId)
  await retry(() => deps.finish(runId, { ...(error ? { error } : {}), ...(waiting ? { waiting } : {}) }))
}

/** `settings` is a sentence when nothing here can run it. */
export async function runLocalAutomation(automation: LocalAutomation, settings: PrivateTurnSettings | string, deps: LocalAutomationDeps): Promise<void> {
  const { bridge, owner } = deps
  const threadId = localAutomationThreadId(automation.id)
  // Its owner may be talking to it. The run waits for that reply.
  await settled(deps, threadId)
  const runId = await deps.claim()
  if (!runId) return
  const turnId = `turn_${runId}`
  const end = turnEnd(bridge, threadId, turnId)
  try {
    if (typeof settings === 'string') return void await report(deps, runId, threadId, settings)
    try {
      await ensureAutomationThread(deps, automation)
      await bridge.call('localThreads.send', { owner, threadId, turnId, ...settings, input: { message: { id: `run_${runId}`, text: automation.instructions } } })
    } catch (error) {
      return void await report(deps, runId, threadId, error instanceof Error && error.message ? error.message : 'The run didn’t start.')
    }
    await report(deps, runId, threadId, await end.ended)
  } finally {
    end.cancel()
  }
}

/** A run this page didn't start: the page was reloaded, or Overlay quit, while it ran. Says how it ended. */
export async function settleLocalAutomation(automationId: string, runId: string, deps: Omit<LocalAutomationDeps, 'claim'>): Promise<void> {
  const threadId = localAutomationThreadId(automationId)
  const { page, error } = await settled(deps, threadId)
  const answered = page?.running || page?.messages.at(-1)?.role === 'assistant'
  await report({ ...deps, claim: async () => null }, runId, threadId, answered ? error : 'Overlay closed before this run finished.')
}
