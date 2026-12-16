import { mediaToolResolver, withMediaInstructions } from '@/server/ai/media-tool-call'
import type { LanguageModelV4CallOptions, LanguageModelV4StreamPart } from '@ai-sdk/provider'
import { extractReasoningMiddleware, wrapLanguageModel } from 'ai'
import { getLanguageModel } from '@/server/ai/model-runtime'
import type { HarnessModelReference } from './secure-model'
import { preserveHarnessSDKFailure } from './execution-failure'
import { recordPublicStreamMetric } from './public-stream-metrics'
import { applyHarnessPromptCache } from './prompt-cache'
import { splitFollowUpStream, splitFollowUpText, withFollowUpInstructions } from '@layernorm/overlay-agent-bridge-protocol/reply-suggestions'
import { retryWithoutToolImages } from '@layernorm/overlay-agent-bridge-protocol'
import { logger } from '@/server/observability/logger'

function logImageRetry(reference: HarnessModelReference) {
  return (detail: { removed: number; status: unknown }) => {
    logger.warn('[harness] model request rejected; retrying without tool images', {
      modelId: reference.modelId, removedImages: detail.removed, status: detail.status,
      runId: (reference.personal ?? reference.native)?.access.runId,
    })
  }
}

async function model(reference: HarnessModelReference) {
  const provider = await getLanguageModel(reference.modelId, undefined, reference.credentialOwnerId, {
    sessionId: reference.sessionId,
    workspaceId: reference.personal?.access.workspaceId ?? reference.native?.access.workspaceId,
  })
  return wrapLanguageModel({ model: provider, middleware: extractReasoningMiddleware({ tagName: 'think' }) })
}

async function recordConfirmedRejection(reference: HarnessModelReference, error: unknown): Promise<void> {
  if ((!reference.personal && !reference.native) || reference.modelId.startsWith('byok/')) return
  const { isConfirmedHarnessModelRejection, recordHarnessModelRejection } = await import('./model-rejection')
  if (isConfirmedHarnessModelRejection(error)) await recordHarnessModelRejection(reference, 'model_unavailable')
}

function captureModelFailure(
  stream: ReadableStream<LanguageModelV4StreamPart>,
  resolveTool: ReturnType<typeof mediaToolResolver>,
  callableTools?: ReadonlySet<string>,
): ReadableStream<LanguageModelV4StreamPart> {
  const reader = stream.getReader()
  return new ReadableStream({
    async pull(controller) {
      try {
        const read = await reader.read()
        const result = read.done ? read : { done: false, value: resolveTool(read.value) } as const
        if (!result.done && callableTools && (result.value.type === 'tool-call' || result.value.type === 'tool-input-start')
          && !callableTools.has(result.value.toolName)) {
          void reader.cancel().catch(_error => {})
          throw new Error('The provider requested a tool that is disabled on this step.')
        }
        if (result.done) controller.close()
        else controller.enqueue(result.value.type === 'error'
          ? { ...result.value, error: preserveHarnessSDKFailure(result.value.error) } : result.value)
      } catch (error) {
        controller.error(preserveHarnessSDKFailure(error))
      }
    },
    cancel(reason) {
      return reader.cancel(reason)
    },
  })
}

function stableOpenAIToolOptions(
  reference: HarnessModelReference, options: LanguageModelV4CallOptions, provider: string,
): LanguageModelV4CallOptions {
  const catalog = reference.openAIStableTools?.catalog
  const choice = options.toolChoice?.type ?? 'auto'
  if ((!reference.native && !reference.personal) || reference.purpose !== 'response' || reference.modelId !== 'openai/gpt-6.2-sol' || !catalog?.length
    || (provider !== 'openai.responses' && provider !== 'gateway')
    || options.providerOptions?.openai?.allowedTools || choice === 'tool') return options

  const active = options.tools ?? []
  if (active.some(tool => tool.type !== 'function' || !catalog.some(definition => definition.name === tool.name))) return options
  const definitions = catalog.map(definition => active.find(tool => tool.type === 'function' && tool.name === definition.name) ?? definition)
  if (choice === 'none' || !active.length) {
    return choice === 'required' ? options : { ...options, tools: definitions, toolChoice: { type: 'none' as const } }
  }
  // A gateway may route to an upstream that cannot enforce Responses allowed_tools.
  if (provider !== 'openai.responses' && process.env.OVERLAY_HARNESS_OPENAI_STABLE_TOOLS !== '1') return options
  const toolNames = active.flatMap(tool => tool.type === 'function' ? [tool.name] : [])
  return {
    ...options, tools: definitions,
    providerOptions: {
      ...options.providerOptions,
      openai: { ...options.providerOptions?.openai, allowedTools: { toolNames, mode: choice } },
    },
  }
}

function responseOptions(reference: HarnessModelReference, options: LanguageModelV4CallOptions) {
  if (reference.purpose !== 'response' || reference.completionCheckActive) return options
  const chat = reference.personal && !reference.personal.automationContext
  const agent = reference.native?.streamToDelivery && !reference.native.sharedRoom
  return chat || agent ? withFollowUpInstructions(options) : options
}

export async function secureModelDoStream(reference: HarnessModelReference, options: LanguageModelV4CallOptions) {
  let selectedModel: Awaited<ReturnType<typeof model>>
  try {
    selectedModel = await model(reference)
  } catch (error) {
    await recordConfirmedRejection(reference, error)
    throw preserveHarnessSDKFailure(error)
  }
  const dispatchStartedAt = performance.now()
  const authority = reference.personal ?? reference.native
  if (authority && reference.publicStreamVersion === 1 && reference.purpose === 'response') {
    recordPublicStreamMetric({
      event: 'model_dispatch', runId: authority.access.runId,
      generation: authority.access.executionGeneration ?? 0, receiptId: authority.receiptId,
      modelId: reference.modelId,
    })
  }
  const withStableTools = stableOpenAIToolOptions(reference, options, selectedModel.provider)
  const explicitCache = reference.purpose === 'response' && (selectedModel.provider === 'openai.responses'
    || (selectedModel.provider === 'gateway' && process.env.OVERLAY_HARNESS_OPENAI_EXPLICIT_CACHE === '1'))
  const response = responseOptions(reference, withStableTools)
  const providerCall = applyHarnessPromptCache(reference.modelId, withMediaInstructions(response), explicitCache)
  let result: Awaited<ReturnType<Awaited<ReturnType<typeof model>>['doStream']>>
  try {
    result = await retryWithoutToolImages(providerCall, next => selectedModel.doStream(next), logImageRetry(reference))
  } catch (error) {
    await recordConfirmedRejection(reference, error)
    throw preserveHarnessSDKFailure(error)
  }
  const toolNames = new Set((options.tools ?? []).flatMap(tool => (
    'name' in tool && typeof tool.name === 'string' ? [tool.name] : []
  )))
  const callableTools = withStableTools === options ? undefined
    : withStableTools.toolChoice?.type === 'none' ? new Set<string>() : toolNames
  const stream = captureModelFailure(response === withStableTools ? result.stream : splitFollowUpStream(result.stream), mediaToolResolver(options), callableTools)
  // The runner still consumes the check. Publish only its settled correction, never speculative check text.
  if (reference.completionCheckActive) return { ...result, stream }
  if (reference.publicStreamVersion === 1 && reference.purpose === 'response') {
    const { publishUnifiedHarnessStream } = await import('./public-stream-publisher')
    return { ...result, stream: publishUnifiedHarnessStream(reference, stream, toolNames, dispatchStartedAt) }
  }
  if (!reference.native?.streamToDelivery) return { ...result, stream }
  const { projectNativeHarnessStream } = await import('./native-model-stream')
  return { ...result, stream: await projectNativeHarnessStream(reference, stream, toolNames) }
}

export async function secureModelDoGenerate(reference: HarnessModelReference, options: LanguageModelV4CallOptions) {
  try {
    const selectedModel = await model(reference)
    const response = responseOptions(reference, options)
    const result = await retryWithoutToolImages(withMediaInstructions(response), next => selectedModel.doGenerate(next), logImageRetry(reference))
    const resolveTool = mediaToolResolver(options)
    return { ...result, content: result.content.map(part => response !== options && part.type === 'text' ? splitFollowUpText(part) : resolveTool(part)) }
  } catch (error) {
    await recordConfirmedRejection(reference, error)
    throw preserveHarnessSDKFailure(error)
  }
}
