import type { LanguageModelV4CallOptions } from '@ai-sdk/provider'
import { withVisibleThinking } from '@layernorm/overlay-agent-bridge-protocol'
import { withFollowUpInstructions } from '@layernorm/overlay-agent-bridge-protocol/reply-suggestions'
import { withMediaInstructions } from '@/server/ai/media-tool-call'
import { applyHarnessPromptCache } from './prompt-cache'
import type { HarnessModelReference } from './secure-model'

function stableOpenAIToolOptions(
  reference: HarnessModelReference, options: LanguageModelV4CallOptions, provider: string, isolated: boolean,
): LanguageModelV4CallOptions {
  const catalog = reference.openAIStableTools?.catalog
  const choice = options.toolChoice?.type ?? 'auto'
  if ((!isolated && !reference.native && !reference.personal) || reference.purpose !== 'response' || reference.modelId !== 'openai/gpt-6.2-sol' || !catalog?.length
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

export function responseOptions(reference: HarnessModelReference, options: LanguageModelV4CallOptions) {
  if (reference.purpose !== 'response' || reference.completionCheckActive) return options
  const chat = reference.personal && !reference.personal.automationContext
  const agent = reference.native?.streamToDelivery && !reference.native.sharedRoom
  return chat || agent ? withFollowUpInstructions(options) : options
}

export function prepareHarnessProviderCall(
  reference: HarnessModelReference, options: LanguageModelV4CallOptions, provider: string, isolated = false,
) {
  const withStableTools = stableOpenAIToolOptions(reference, options, provider, isolated)
  const explicitCache = reference.purpose === 'response' && (provider === 'openai.responses'
    || (provider === 'gateway' && process.env.OVERLAY_HARNESS_OPENAI_EXPLICIT_CACHE === '1'))
  const response = responseOptions(reference, withStableTools)
  const cached = applyHarnessPromptCache(reference.modelId, withMediaInstructions(response), explicitCache)
  // Only a reply that is shown live has anywhere to show thinking.
  const shown = reference.purpose === 'response' && reference.publicStreamVersion === 1 && !reference.completionCheckActive
  const providerCall = shown ? withVisibleThinking(reference.modelId, cached) : cached
  return { withStableTools, response, providerCall }
}
