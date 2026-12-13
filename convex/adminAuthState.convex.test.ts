import { beforeAll, describe, expect, test } from 'vitest'
import { convexTest } from 'convex-test'
import { makeFunctionReference } from 'convex/server'
import schema from './schema'

const modules = import.meta.glob('./**/*.ts')
const adminSecret = 'admin-console-secret'
const internalSecret = 'web-internal-secret'
const consume = makeFunctionReference<'mutation'>('admin/authState:consume')

beforeAll(() => {
  process.env.ADMIN_API_SECRET = adminSecret
  process.env.INTERNAL_API_SECRET = internalSecret
})

describe('admin auth state consumption', () => {
  test('consumes a state hash once', async () => {
    const convex = convexTest(schema, modules)
    const args = {
      serverSecret: adminSecret,
      stateHash: 'A'.repeat(43),
      expiresAt: Date.now() + 60_000,
    }

    await expect(convex.mutation(consume, args)).resolves.toEqual({ consumed: true })
    await expect(convex.mutation(consume, args)).resolves.toEqual({ consumed: false })
  })

  test('rejects the internal API secret', async () => {
    const convex = convexTest(schema, modules)
    await expect(convex.mutation(consume, {
      serverSecret: internalSecret,
      stateHash: 'A'.repeat(43),
      expiresAt: Date.now() + 60_000,
    })).rejects.toThrow(/Unauthorized/)
  })

  test('rejects malformed state hashes', async () => {
    const convex = convexTest(schema, modules)
    await expect(convex.mutation(consume, {
      serverSecret: adminSecret,
      stateHash: 'not-a-state-hash',
      expiresAt: Date.now() + 60_000,
    })).rejects.toThrow(/Invalid auth state/)
  })

  test('does not store an already expired state', async () => {
    const convex = convexTest(schema, modules)
    const stateHash = 'B'.repeat(43)

    await expect(convex.mutation(consume, {
      serverSecret: adminSecret,
      stateHash,
      expiresAt: Date.now() - 1,
    })).resolves.toEqual({ consumed: false })

    const rows = await convex.run(async ctx => await ctx.db.query('adminAuthStateConsumptions').collect())
    expect(rows).toEqual([])
  })

  test('prunes expired rows on a later consume call', async () => {
    const convex = convexTest(schema, modules)
    const expiredHash = 'C'.repeat(43)
    const activeHash = 'D'.repeat(43)
    await convex.run(async ctx => {
      await ctx.db.insert('adminAuthStateConsumptions', {
        stateHash: expiredHash,
        consumedAt: Date.now() - 120_000,
        expiresAt: Date.now() - 60_000,
      })
    })

    await expect(convex.mutation(consume, {
      serverSecret: adminSecret,
      stateHash: activeHash,
      expiresAt: Date.now() + 60_000,
    })).resolves.toEqual({ consumed: true })

    const rows = await convex.run(async ctx => await ctx.db.query('adminAuthStateConsumptions').collect())
    expect(rows.map(row => row.stateHash)).toEqual([activeHash])
  })
})
