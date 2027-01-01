import { createHash } from 'node:crypto'
import { createConnection } from 'node:net'
import { test, vi } from 'vitest'
import { subscriptionStatelessRequest } from '@/server/ai/subscriptions/request-validation'
import { createOpenAI } from '@ai-sdk/openai'
import { MockLanguageModelV4 } from 'ai/test'
import type { LanguageModelV4StreamPart } from '@ai-sdk/provider'
import { tool } from 'ai'
import { z } from 'zod'
import * as state from '@overlay/agent-runtime/harness-state'
import { agentPersonaNote, computerCapabilityNote } from '@/server/agent/shared-agent-instructions'
import { buildHarnessStepInstructions, HARNESS_CONTROL_TOOLS } from '@/server/harness/context'
import { runOverlayHarness } from '@/server/harness/runner'
import type { HarnessExecutionPorts } from '@/server/harness/ports'
import { harnessToolResultEvidence } from '@/server/harness/tool-evidence'
import { harnessModelResponseFailure } from '@/server/harness/model-usage'
import { getLanguageModel } from '@/server/ai/model-runtime'

vi.mock('server-only', () => ({}))
vi.mock('@/server/harness/harness-alerts', () => ({ reportHarnessRetrying: vi.fn(), reportHarnessStopped: vi.fn() }))
vi.mock('@/server/ai/model-runtime', () => ({ getLanguageModel: vi.fn() }))

const hash = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex')
function rpc(message: object): Promise<string> {
  return new Promise((resolve, reject) => {
    const socket = createConnection(process.env.HARBOR_SOCKET!)
    let text = ''
    socket.on('error', reject).setEncoding('utf8').on('data', chunk => { text += chunk })
    socket.on('end', () => text ? resolve(text) : reject(new Error('Harbor disconnected')))
    socket.write(JSON.stringify(message) + '\n')
  })
}

const modelId = 'openai/gpt-6.2-sol'
function memoryPorts(goal: string, allowedToolIds: string[], offline: boolean) {
  const owner = 'harbor'
  let current = state.createHarnessSnapshot({ runId: 'trial', goal, constraints: [], policy: {
    actorUserId: 'user', allowedToolIds, requiresPlan: false, publicProgressVersion: 1,
    deadlineAt: Date.now() + 3600000, executionPolicyVersion: 2, spendingMode: 'none', maxCostMicros: 0,
  } }, Date.now())
  const receipts = new Set<string>()
  const ports: HarnessExecutionPorts = {
    claim: async () => { current = state.claimHarnessExecution(current, owner, Date.now()); return true },
    read: async () => current,
    apply: async (_id, operation) => {
      const now = Date.now()
      switch (operation.type) {
        case 'record_tool_failure': break
        case 'reserve_model': current = state.reserveHarnessModel(current, operation.id, operation.maxCostMicros, now); break
        case 'replace_plan': current = state.replaceHarnessPlan(current, operation.steps, now); break
        case 'transition_step': current = state.transitionHarnessStep(current, operation, now); break
        case 'block':
          if (operation.diagnostic) current = state.recordHarnessDiagnostic(current, operation.diagnostic, now)
          current = state.blockHarness(current, operation.blocker, now)
          break
        case 'resume': current = state.resumeHarness(current, now); break
        case 'checkpoint': current = state.checkpointHarness(
          current, operation.summary, now, operation.purpose, operation.unverifiedNarrative,
        ); break
        case 'set_compaction': current = state.setHarnessCompaction(current, operation.compaction, now); break
        case 'finish': current = state.finishHarness(current, now, operation.resultSummary); break
        case 'terminate':
          current = state.terminateHarness(current, operation.status, operation.reason, now, operation.diagnostic)
          break
        case 'wait_for_children': current = state.waitForHarnessChildren(current, now); break
        case 'settle_child': current = state.settleHarnessChild(current, await ports.readChild(operation.childRunId), now); break
        case 'record_evidence': current = state.recordHarnessEvidence(current, operation.evidence, now); break
        default: throw new Error(`Unexpected fixture operation: ${operation.type}`)
      }
      return current
    },
    readEvidence: async id => current.evidence.find(item => item.id === id) ?? null,
    authorizeTool: async name => { if (!allowedToolIds.includes(name)) throw new Error('Tool unavailable') },
    renewLease: async () => {},
    prepareModel: async request => ({ messages: request.messages,
      instructions: buildHarnessStepInstructions(current, request.instructionContext), activeToolNames: request.toolNames }),
    recordModelStep: async (step, id) => {
      if (receipts.has(id)) throw new Error('Duplicate receipt')
      receipts.add(id)
      const receipt = {
        id, modelId: offline ? 'fixture' : modelId, provider: offline ? 'fixture' : 'openai',
        inputTokens: step.usage.inputTokens ?? 0, outputTokens: step.usage.outputTokens ?? 0,
        reasoningTokens: step.usage.outputTokenDetails.reasoningTokens ?? 0,
        cacheReadTokens: step.usage.inputTokenDetails.cacheReadTokens ?? 0,
        cacheWriteTokens: 0, contextWindow: 128000, costMicros: 0,
      }
      if (!offline) {
        receipt.costMicros = Math.ceil(2 * receipt.inputTokens - 1.9 * receipt.cacheReadTokens + 10 * receipt.outputTokens)
      }
      await rpc({ type: 'usage', receipt, observedModel: step.response.modelId })
      if (!offline && !/^gpt-6\.2-sol(?:-\d{4}-\d{2}-\d{2})?$/.test(step.response.modelId ?? '')) throw new Error('Unexpected provider model')
      current = state.recordHarnessReceipt(current, { ...receipt, responseFailure: harnessModelResponseFailure(step) }, Date.now())
    },
    recordToolResult: async event => {
      const now = Date.now()
      current = state.recordHarnessEvidence(current, harnessToolResultEvidence(event, now), now)
    },
    delegate: async () => { throw new Error('No workers') },
    readChild: async () => { throw new Error('No workers') },
    waitForChildren: async () => { throw new Error('No workers') },
    waitForInput: async () => null, waitForApproval: async () => null,
    continueExecution: async () => { throw new Error('Unexpected rollover') },
  }
  return ports
}

function fixture() {
  let calls = 0
  return new MockLanguageModelV4({ doStream: async options => {
    const first = calls++ === 0
    if (!first && !JSON.stringify(options.prompt).includes('container-receipt-42')) throw new Error('Missing command output')
    const parts: LanguageModelV4StreamPart[] = [{ type: 'stream-start', warnings: [] }]
    if (first) parts.push({ type: 'tool-call', toolCallId: 'cmd1', toolName: 'computer_exec',
      input: JSON.stringify({ command: 'printf 42 > /tmp/result && cat /tmp/receipt' }) })
    else parts.push({ type: 'text-start', id: 't' }, { type: 'text-delta', id: 't', delta: 'Wrote 42.' }, { type: 'text-end', id: 't' })
    parts.push({ type: 'finish', finishReason: { unified: first ? 'tool-calls' : 'stop', raw: 'fixture' },
      usage: { inputTokens: { total: 10, noCache: 2, cacheRead: 8, cacheWrite: 0 }, outputTokens: { total: 1, text: 1, reasoning: 0 } } })
    return { stream: new ReadableStream({ start(controller) { parts.forEach(p => controller.enqueue(p)); controller.close() } }) }
  } })
}

test('execute a single isolated Harbor trial', async () => {
  const { goal, offline, scored } = JSON.parse(await rpc({ type: 'start' }))
  const outputLimit = scored ? 8192 : 2048
  const names = new Set(['computer_exec'])
  const tools = { computer_exec: tool({ description: 'Run a shell command inside the task computer.',
    inputSchema: z.object({ command: z.string().min(1), cwd: z.string().optional() }),
    execute: async input => JSON.parse(await rpc({ type: 'exec', input })),
  }) }
  const provider = offline ? fixture() : createOpenAI({ apiKey: process.env.BENCHMARK_OPENAI_API_KEY,
    baseURL: 'https://api.openai.com/v1',
    fetch: async (url, init) => {
      const body = subscriptionStatelessRequest(JSON.parse(String(init?.body)))
      const payload = JSON.stringify(body)
      if (String(url) !== 'https://api.openai.com/v1/responses' || body.model !== 'gpt-6.2-sol'
          || (body.reasoning as { effort?: string })?.effort !== 'medium' || body.max_output_tokens !== outputLimit || body.store !== false
          || Buffer.byteLength(payload) > (scored ? 224000 : 64000)) throw new Error('Outside request limits')
      await rpc({ type: 'request', effort: 'medium', model: body.model, wireTools: hash(body.tools ?? []) })
      const response = await fetch(url, { ...init, body: payload, redirect: 'error' })
      if (!response.ok) {
        const error = (await response.clone().json().catch(() => null))?.error
        const safe = (field: unknown) => typeof field === 'string' && /^[\w.\[\]]{1,80}$/.test(field) ? field : '-'
        console.warn('Provider rejection', response.status, safe(error?.code), safe(error?.param))
      }
      return response
    } }).responses('gpt-6.2-sol')
  const stream = provider.doStream.bind(provider)
  provider.doStream = async options => {
    await rpc({ type: 'dispatch', prompt: hash(options.prompt), tools: hash(options.tools ?? []) })
    return stream(options)
  }
  vi.mocked(getLanguageModel).mockResolvedValue(provider)
  const instructions = agentPersonaNote({ name: 'Overlay', instructions: 'Work on the isolated Linux task computer.', availableTools: names }) + computerCapabilityNote(names)
  const result = await runOverlayHarness({ instructions, messages: [{ role: 'user', content: goal }], tools,
    model: { modelId, credentialOwnerId: 'user' }, completionCheck: true,
    settings: { maxOutputTokens: outputLimit, providerOptions: { openai: { reasoningEffort: 'medium', store: false } } },
  }, memoryPorts(goal, [...names, ...HARNESS_CONTROL_TOOLS], offline))
  await rpc({ type: 'end', status: result.snapshot.status })
  if (result.snapshot.status !== 'completed') throw new Error('Incomplete trial')
})
