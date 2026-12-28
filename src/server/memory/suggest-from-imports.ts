import 'server-only'

import { randomUUID } from 'node:crypto'
import { FatalError } from 'workflow'
import { ActConversationServiceError } from '@/server/conversations/ActEntitlementService'
import { authorizeBackground, chargeBackground, generateBackground } from '@/server/ai/background-text'
import { getOverlayServerContext } from '@/server/bootstrap'
import { readThreadModelLimits } from '@/server/chat/thread-memory/budget'
import { lazyConvex as convex } from '@/server/database/lazy-convex'
import { getInternalApiSecret } from '@/server/shared/internal-api-secret'
import { MEMORY_SUGGESTION_INSTRUCTIONS, memorySuggestionPrompt, readMemorySuggestions } from '@/shared/knowledge/memory-suggestions'

/** The most a run reads, whatever the model could take. About 40,000 tokens. */
const MAX_CHARACTERS = 160_000
const OUTPUT_TOKENS = 4_000
const KNOWN_MEMORIES = 200

type Words = { chats: Array<{ title: string; updatedAt: number; messages: string[] }>; modelId: string | null }

type MemoryService = ReturnType<typeof getOverlayServerContext>['memoryService']
const DEPENDENCIES = {
  words: (args: { workspaceId: string; userId: string; maxCharacters: number }) => convex.query<Words>('chat/importedChats:ownWordsByServer', {
    serverSecret: getInternalApiSecret(), ...args,
  }, { throwOnError: true }),
  authorize: authorizeBackground,
  limits: (modelId: string, userId: string) => readThreadModelLimits(modelId, userId),
  memories: (...args: Parameters<MemoryService['list']>): Promise<Array<{ content: string }>> => getOverlayServerContext().memoryService.list(...args),
  generate: generateBackground,
  charge: chargeBackground,
}

/**
 * Reads the person's own words in the chats they imported and suggests memories to review; nothing is saved. It runs
 * only when they ask, on their own agent's model, so it adds no provider, key or data policy they haven't chosen.
 */
export async function suggestMemoriesFromImports({ userId, workspaceId, billingProgrammaticSubjectId }: {
  userId: string
  workspaceId: string
  billingProgrammaticSubjectId?: string
}, deps = DEPENDENCIES): Promise<{ ok: true; suggestions: string[] } | { ok: false; reason: 'budget' | 'model' } | { ok: false; reason: 'refused'; status: number; message: string }> {
  const words = await deps.words({ workspaceId, userId, maxCharacters: MAX_CHARACTERS })
  if (!words?.chats.length) return { ok: true, suggestions: [] }
  if (!words.modelId) throw new Error('The person’s agent has no model')

  const operationId = `memory.suggestions:${randomUUID()}`
  const request = { scope: { actorUserId: userId, workspaceId }, modelId: words.modelId, billingProgrammaticSubjectId }
  // Refused when their role or plan doesn't allow memory or their agent's model, as on Free without their own AI
  // account, or when they only allow models that keep no data.
  const authorized = await deps.authorize(request, operationId, { usesMemory: true }).catch((error: unknown) => {
    if (FatalError.is(error)) return { ok: false as const, reason: 'model' as const }
    // Its message already says what to do, such as choosing a plan or another model.
    if (error instanceof ActConversationServiceError && error.statusCode < 500 && typeof error.payload.message === 'string') {
      return { ok: false as const, reason: 'refused' as const, status: error.statusCode, message: error.payload.message }
    }
    throw error
  })
  if (authorized && 'ok' in authorized) return authorized
  if (!authorized) return { ok: false, reason: 'budget' }
  const [limits, saved] = await Promise.all([
    deps.limits(words.modelId, userId),
    deps.memories({ scope: 'owner', userId, workspaceId }),
  ])
  const known = saved.slice(0, KNOWN_MEMORIES).map((memory) => memory.content)
  // Two characters a token leaves room for languages that take more tokens than English.
  const room = Math.min(MAX_CHARACTERS, Math.max(8_000, (limits.contextWindow - OUTPUT_TOKENS) * 2))
  const result = await deps.generate(request, {
    prompt: memorySuggestionPrompt(words.chats, known, room),
    maxOutputTokens: Math.min(limits.maxOutputTokens, OUTPUT_TOKENS),
    requiresZeroDataRetention: authorized.requiresZeroDataRetention,
  }, MEMORY_SUGGESTION_INSTRUCTIONS)
  await deps.charge(request, operationId, result.usage)
  const suggestions = readMemorySuggestions(result.text, known)
  if (suggestions === null) throw new Error('The model’s answer could not be read')
  return { ok: true, suggestions }
}
