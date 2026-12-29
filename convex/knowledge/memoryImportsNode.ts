'use node'

import { randomUUID } from 'node:crypto'
import type { FlexibleSchema } from 'ai'
import { v } from 'convex/values'
import { internal } from '../_generated/api'
import { internalAction, type ActionCtx } from '../_generated/server'
import { generateBilledObject, memoryModelId } from '../lib/billedGeneration'
import {
  cutText, factsWithoutModel, MEMORY_IMPORT_INSTRUCTIONS, MemoryImportSchema, readImportedFacts, type ImportedFact, type MemoryImportAnswer,
} from '../../src/shared/knowledge/memory-import'

/** Actions stop at ten minutes; the next one goes on. */
const RUN_MS = 5 * 60_000
const OUTPUT_TOKENS = 8_000

/**
 * Text as facts. A model sorts it on the workspace's budget. When its answer can't be used, as when a dense text makes it
 * too long, the text is read again in halves. Without budget (every Free workspace) or a usable answer, each line becomes
 * a memory, so nothing the person gave is lost.
 */
async function readText(ctx: ActionCtx, payer: { userId: string; workspaceId: string }, modelId: string, text: string, operation: string, halvings = 2): Promise<ImportedFact[]> {
  const answer = await generateBilledObject<MemoryImportAnswer>(ctx, {
    payer, modelId, chargeOperationId: operation,
    instructions: MEMORY_IMPORT_INSTRUCTIONS, prompt: `<text>\n${text.replaceAll('<', '&lt;')}\n</text>`,
    maxOutputTokens: OUTPUT_TOKENS, schema: MemoryImportSchema as FlexibleSchema<MemoryImportAnswer>,
  })
  if (answer.status === 'ok') return readImportedFacts(answer.object)
  if (answer.status !== 'error' || !halvings) return factsWithoutModel(text)
  const halves = await Promise.all(cutText(text, Math.max(200, Math.ceil(text.length / 2)))
    .map((half, index) => readText(ctx, payer, modelId, half, `${operation}_${index}`, halvings - 1)))
  return halves.flat()
}

export const run = internalAction({
  args: { importId: v.id('memoryImports') },
  handler: async (ctx, { importId }) => {
    const runner = randomUUID(), until = Date.now() + RUN_MS, modelId = memoryModelId()
    while (true) {
      const work = await ctx.runMutation(internal.knowledge.memoryImports.claim, { importId, runner })
      if (!work) return
      const payer = { userId: work.userId, workspaceId: work.workspaceId }
      const allowed = await ctx.runQuery(internal.knowledge.memoryImports.mayUseModel, { userId: work.userId, modelId })
      const read = await Promise.all(work.pieces.map(async piece => ({ pieceId: piece.pieceId, facts: allowed
        ? await readText(ctx, payer, modelId, piece.text, `memory_import_${piece.pieceId}_${piece.attempt}`) : factsWithoutModel(piece.text) })))
      // One after the other: they all update the same totals.
      for (const { pieceId, facts } of read) await ctx.runMutation(internal.knowledge.memoryImports.save, { importId, pieceId, facts })
      if (Date.now() < until) continue
      await ctx.runMutation(internal.knowledge.memoryImports.handOver, { importId, runner })
      return
    }
  },
})
