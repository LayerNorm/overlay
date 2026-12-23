import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import vm from 'node:vm'
import ts from 'typescript'

type AuthType = 'session' | 'access-token' | 'api-key' | 'service'

/** Runs the real route, so a native request refused by the server can't pass unnoticed. */
async function requestDeletion(options: {
  authType: AuthType
  proof?: string
  origin?: string
}): Promise<{ status: number; deleted: string[] }> {
  const deleted: string[] = []
  const dependencies: Record<string, unknown> = {
    'next/server': { NextResponse: Response },
    '@/server/observability/logger': { logger: { info() {}, error() {} } },
    '@/server/auth/account-deletion-proof': {
      isValidAccountDeletionProof: (proof: unknown, userId: string) => proof === `proof-for-${userId}`,
    },
    '@/server/account/AccountDeletionService': {
      AccountDeletionService: class {
        async deleteAccount({ userId }: { userId: string }) {
          deleted.push(userId)
          return { deletedRowCount: 1 }
        }
      },
    },
    '@/server/auth/app-api-auth': {
      resolveAuthenticatedAppUser: async () => ({ userId: 'user-1', authType: options.authType }),
    },
    '@/server/auth/session': { getOverlaySession: async () => null, clearOverlaySession: async () => undefined },
    '@/server/bootstrap': { getOverlayServerContext: () => ({ auditService: { record: async () => {} } }) },
    '@/server/security/rate-limit': { getClientIp: () => '127.0.0.1', enforceRateLimits: async () => null },
  }
  const source = readFileSync(new URL('../../app/api/account/delete/route.ts', import.meta.url), 'utf8')
  const compiled = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText
  const loaded = { exports: {} as { POST: (request: Request) => Promise<Response> } }
  vm.runInNewContext(`(function(require,module,exports){${compiled}\n})`, { Response, Headers })(
    (id: string) => {
      assert.ok(Object.hasOwn(dependencies, id), `Unexpected dependency: ${id}`)
      return dependencies[id]
    },
    loaded,
    loaded.exports,
  )
  const url = 'https://app.example/api/account/delete'
  const request = new Request(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...(options.origin ? { origin: options.origin } : {}) },
    body: JSON.stringify({ confirmation: 'DELETE', deletionProof: options.proof }),
  })
  const response = await loaded.exports.POST(Object.assign(request, { nextUrl: new URL(url) }))
  return { status: response.status, deleted }
}

test('a native app deletes the account with its own sign-in proof', async () => {
  assert.deepEqual(await requestDeletion({ authType: 'access-token', proof: 'proof-for-user-1' }), {
    status: 200,
    deleted: ['user-1'],
  })
})

test('a token without a valid proof, or another kind of key with one, deletes nothing', async () => {
  for (const options of [
    { authType: 'access-token' },
    { authType: 'access-token', proof: 'proof-for-user-2' },
    { authType: 'api-key', proof: 'proof-for-user-1' },
    { authType: 'service', proof: 'proof-for-user-1' },
  ] as const) {
    assert.deepEqual(await requestDeletion(options), { status: 403, deleted: [] })
  }
})

test('a browser session still needs the same origin, and a proof does not replace it', async () => {
  assert.equal((await requestDeletion({ authType: 'session', origin: 'https://app.example' })).status, 200)
  for (const origin of [undefined, 'https://other.example']) {
    assert.deepEqual(await requestDeletion({ authType: 'session', origin, proof: 'proof-for-user-1' }), {
      status: 403,
      deleted: [],
    })
  }
})
