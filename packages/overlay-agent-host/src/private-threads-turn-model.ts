import { createAnthropic } from '@ai-sdk/anthropic'
import { createGoogleGenerativeAI } from '@ai-sdk/google'
import { createOpenAI } from '@ai-sdk/openai'
import { createOpenRouter } from '@openrouter/ai-sdk-provider'
import { wrapLanguageModel, type LanguageModel } from 'ai'
import { applyHarnessPromptCache, harnessStateMessage, retryWithoutToolImages, splitFollowUpStream, withFollowUpInstructions, withVisibleThinking } from '@layernorm/overlay-agent-bridge-protocol'
import { createOverlayRelayModel } from './private-threads-overlay-model.js'
import type { PrivateTurnModel } from './private-threads-protocol.js'

/** `relayFetch` adds the turn's access to Overlay's relay and renews it. */
export function createModel(model: PrivateTurnModel, relayFetch?: typeof fetch): LanguageModel {
  switch (model.provider) {
    case 'anthropic': return createAnthropic({ apiKey: model.apiKey })(model.modelId)
    case 'openai': return createOpenAI({ apiKey: model.apiKey })(model.modelId)
    case 'google': return createGoogleGenerativeAI({ apiKey: model.apiKey })(model.modelId)
    case 'openrouter': return createOpenRouter({ apiKey: model.apiKey })(model.modelId)
    case 'overlay': return createOverlayRelayModel(model.modelId, model.relay, relayFetch)
  }
}

/** A provider can refuse a request because of an image a tool returned. Send it once more without those images. */
export function withImageRecovery(model: LanguageModel): LanguageModel {
  if (typeof model === 'string') return model
  return wrapLanguageModel({
    model: model as Parameters<typeof wrapLanguageModel>[0]['model'],
    middleware: {
      specificationVersion: 'v4',
      wrapGenerate: ({ params, model: inner }) => retryWithoutToolImages(params, next => inner.doGenerate(next)),
      wrapStream: ({ params, model: inner }) => retryWithoutToolImages(params, next => inner.doStream(next)),
    },
  })
}

/** Supply working state to the response model without adding it to the transcript or compaction. */
export function withPrivateHarnessPrompt(model: LanguageModel, workingState: () => string | null): LanguageModel {
  if (typeof model === 'string') return model
  return wrapLanguageModel({
    model: model as Parameters<typeof wrapLanguageModel>[0]['model'],
    middleware: {
      specificationVersion: 'v4',
      wrapStream: async ({ model: inner, params }) => {
        const options = withFollowUpInstructions(params)
        const result = await inner.doStream(withVisibleThinking(inner.modelId, options))
        return options === params ? result : { ...result, stream: splitFollowUpStream(result.stream) }
      },
      transformParams: async ({ params }) => {
        const state = workingState()
        if (state === null) return params
        const directSol = model.provider === 'openai.responses' && model.modelId === 'gpt-6.2-sol'
        return applyHarnessPromptCache(directSol ? 'openai/gpt-6.2-sol' : '', {
          ...params, prompt: [...params.prompt, harnessStateMessage(state)],
        }, directSol)
      },
    },
  })
}
