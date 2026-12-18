import { generateText } from 'ai'
import { harnessSummaryInstructions } from '@/server/harness/continuity-policy'
import { usableSummary } from '@/server/harness/prepare-context'
import type { HarnessSnapshot } from '@overlay/agent-runtime/harness-state'
import type { HarnessExecutionResult } from '@/server/harness/runner'
import type { ModelMessage, ToolSet } from 'ai'
import { createInterface } from 'node:readline'
import type { LanguageModelV4CallOptions } from '@ai-sdk/provider'
import { createOpenAI } from '@ai-sdk/openai'
import { z } from 'zod/v3'
import { executeHarness } from '@/server/harness/runner'
import { prepareHarnessProviderCall } from '@/server/harness/prepare-provider-call'
import { benchmarkState } from './state'
import { benchmarkTools, type SandboxCall } from './tools'

const trialSchema = z.object({
  instruction: z.string().min(1),
  modelId: z.literal('gpt-6.2-sol'),
  timeoutSeconds: z.number().positive(),
  startedAtMs: z.number().int().positive().optional(),
  effort: z.literal('medium'),
})

export async function runIsolated(
  trial: z.infer<typeof trialSchema>,
  sandbox: SandboxCall,
  trace: (event: Record<string, unknown>) => void,
  localInstructions?: string,
  fixture?: { tools: ToolSet; history: ModelMessage[] },
  host: {
    ask?: (question: string) => Promise<string>
    parent?: HarnessSnapshot
    runId?: string
    constraints?: string[]
  } = {},
): Promise<HarnessExecutionResult> {
  const modelId = 'openai/' + trial.modelId
  const provider = createOpenAI({
    apiKey: process.env.OPENAI_API_KEY,
    baseURL: process.env.OPENAI_BASE_URL,
  }).responses(trial.modelId)
  const tools = fixture?.tools ?? benchmarkTools(sandbox, true)
  const deadlineAt = (trial.startedAtMs ?? Date.now()) + trial.timeoutSeconds * 1000
  let summaryIndex = 0
  const directory = process.env.OVERLAY_RUN_DIRECTORY
  const createRun = () =>
    benchmarkState({
      directory,
      identity: JSON.stringify([process.cwd(), localInstructions, fixture?.history, host.constraints]),
      ...host,
      summarize: async ({ prompt, targetSummaryTokens }) => {
        const result = await generateText({
          model: provider,
          system: harnessSummaryInstructions(targetSummaryTokens),
          prompt,
          maxOutputTokens: Math.min(16384, targetSummaryTokens + 2048),
          providerOptions: { openai: { reasoningEffort: 'medium', store: false } },
        })
        const usage = result.usage
        trace({
          type: 'model',
          id: 'summary:' + summaryIndex++,
          modelId,
          inputTokens: usage.inputTokens ?? 0,
          outputTokens: usage.outputTokens ?? 0,
          cacheReadTokens: usage.inputTokenDetails.cacheReadTokens ?? 0,
          cacheWriteTokens: usage.inputTokenDetails.cacheWriteTokens ?? 0,
          reasoningTokens: usage.outputTokenDetails.reasoningTokens ?? 0,
          toolNames: [],
        })
        return usableSummary(result.text, prompt, targetSummaryTokens)
      },
      child: async (request, runId, parent) => {
        const subset = Object.fromEntries(
          Object.entries(tools).filter(([id]) => request.allowedToolIds.includes(id)),
        )
        const child = await runIsolated(
          { ...trial, instruction: request.goal, startedAtMs: deadlineAt - trial.timeoutSeconds * 1000 },
          sandbox,
          (event) => trace({ ...event, childRunId: runId }),
          localInstructions,
          { tools: subset, history: [] },
          { ask: host.ask, parent, runId, constraints: request.constraints },
        )
        return child.snapshot
      },
      goal: trial.instruction,
      modelId,
      toolNames: Object.keys(tools),
      trace,
      deadlineAt,
    })
  let result
  let run = createRun()
  do {
    result = await executeHarness(
      {
        instructions:
          localInstructions ??
          'You are working in a disposable benchmark task container. Follow the user request and use the shell to inspect and test your work.',
        messages: [...(fixture?.history ?? []), { role: 'user', content: trial.instruction }],
        model: { modelId, credentialOwnerId: 'benchmark', purpose: 'response' },
        tools,
        completionCheck: true,
        continuation: run.continuation(),
        settings: {
          maxOutputTokens: 16_384,
          providerOptions: {
            openai: { reasoningEffort: trial.effort, store: false, systemMessageMode: 'developer' },
          },
        },
      },
      run.ports,
      (reference) => {
        function prepare(options: LanguageModelV4CallOptions) {
          const { providerCall } = prepareHarnessProviderCall(reference, options, provider.provider, true)
          const explicit = !!providerCall.providerOptions?.openai?.promptCacheOptions
          trace({ type: 'dispatch', provider: provider.provider, explicit })
          // Sol rejects the strict artifact-id schema. Overlay still validates every tool input.
          return {
            ...providerCall,
            tools: providerCall.tools?.map((tool) =>
              tool.type === 'function' ? { ...tool, strict: false } : tool,
            ),
          }
        }
        return {
          specificationVersion: 'v4',
          modelId: provider.modelId,
          provider: provider.provider,
          supportedUrls: provider.supportedUrls,
          doStream: (opts) => provider.doStream(prepare(opts)),
          doGenerate: (opts) => provider.doGenerate(prepare(opts)),
        }
      },
      true,
    )
    if (directory && result.outcome === 'continued') run = createRun()
  } while (result.outcome === 'continued' && run.continuation())
  return result
}

export async function harbor() {
  const lines = createInterface({ input: process.stdin })
  const input = lines[Symbol.asyncIterator]()
  const emit = (event: Record<string, unknown>) => process.stdout.write(JSON.stringify(event) + '\n')
  const first = await input.next()
  const trial = trialSchema.parse(JSON.parse(first.value ?? 'null'))
  const key = process.env.OPENAI_API_KEY
  if (!key) throw new Error('OPENAI_API_KEY is missing from the host environment.')

  let nextCall = 0
  const responses = new Map<number, { resolve(value: unknown): void; reject(error: Error): void }>()
  const readResponses = async () => {
    try {
      for (;;) {
        const { done, value } = await input.next()
        if (done) break
        const response = JSON.parse(value) as { id: number; output?: unknown; error?: string }
        const call = responses.get(response.id)
        if (!call) continue
        responses.delete(response.id)
        if (response.error) call.reject(new Error(response.error))
        else call.resolve(response.output)
      }
    } finally {
      for (const call of responses.values()) call.reject(new Error('Harbor closed the sandbox transport.'))
      responses.clear()
    }
  }
  const reader = readResponses()
  const sandbox: SandboxCall = (action, args) =>
    new Promise((resolve, reject) => {
      const id = ++nextCall
      const timeout = setTimeout(
        () => {
          responses.delete(id)
          reject(new Error('Sandbox tool transport timed out.'))
        },
        action === 'exec' ? Number(args.timeoutMs ?? 60_000) + 20_000 : 50_000,
      )
      responses.set(id, {
        resolve: (output) => {
          clearTimeout(timeout)
          resolve(output)
        },
        reject: (error) => {
          clearTimeout(timeout)
          reject(error)
        },
      })
      emit({ type: 'sandbox', id, action, args })
    })
  try {
    const result = await runIsolated(trial, sandbox, emit)
    emit({
      type: 'result',
      outcome: result.outcome,
      status: result.snapshot.status,
      answer: result.snapshot.resultSummary ?? '',
      blockerKind: result.snapshot.blocker?.kind,
      diagnostic: result.snapshot.diagnostic?.code,
    })
  } finally {
    lines.close()
    await reader
  }
}
