import { answerQuestions } from './questions'
import { encodeRunQuestions } from '@layernorm/overlay-agent-bridge-protocol/run-questions'
import { expect, test } from 'bun:test'
import { createHash } from 'node:crypto'
import { mkdtemp, readFile, realpath, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { respond } from './decisions'
import { browserLogin, credentials } from './login'
import { localAccess } from './local'

test('login rejects a mismatched state, proves possession and rotates an origin-specific session', async () => {
  const origin = 'https://overlay.works'
  let challenge = ''
  const session = { user: { id: 'user' }, accessToken: 'expired', refreshToken: 'refresh' }
  const account = {
    async authorizeNative({ state, redirectUri, codeChallenge }: Record<string, string>) {
      expect(redirectUri).toBe(origin + '/auth/native/callback')
      challenge = codeChallenge
      return { authorizationUrl: 'https://api.workos.com/user_management/authorize?state=' + state }
    },
    async exchangeNative(code: string, verifier: string) {
      expect(code).toBe('test-code')
      expect(createHash('sha256').update(verifier).digest('base64url')).toBe(challenge)
      return { session }
    },
    async refreshNative(refresh: string, user: string) {
      expect([refresh, user]).toEqual(['refresh', 'user'])
      return { session: { ...session, accessToken: 'new', refreshToken: 'new-refresh' } }
    },
  } as unknown as Parameters<typeof browserLogin>[1]
  const values = new Map<string, string>()
  const vault = {
    async get({ name }: { name: string }) {
      return values.get(name) ?? null
    },
    async set({ name, value }: { name: string; value: string }) {
      values.set(name, value)
    },
    async delete({ name }: { name: string }) {
      values.delete(name)
    },
  }
  const login = () =>
    browserLogin(origin, account, async (url) => {
      const state = new URL(url).searchParams.get('state')!
      const callback = 'http://127.0.0.1:' + state.split('_')[1] + '/callback?code=test-code&state='
      expect((await fetch(callback + 'wrong')).status).toBe(400)
      expect((await fetch(callback + state)).status).toBe(200)
    })
  expect(await credentials('login', origin, account, vault, login)).toBe('expired')
  await expect(credentials('load', 'https://other.example', account, vault)).rejects.toThrow()
  expect(await credentials('load', origin, account, vault)).toBe('new')
  expect(JSON.parse(values.get(origin)!).refreshToken).toBe('new-refresh')
  await credentials('logout', origin, account, vault)
  expect(values.size).toBe(0)
})
test('approval and input bind to the exact pending run and do not default to consent', async () => {
  const base = { id: 'run', conversationId: 'conversation' }
  const run = {
    ...base,
    status: 'waiting_for_approval',
    approval: { requests: [{ toolName: 'write', input: { path: 'x' } }], token: 'approval-token' },
    inputRequest: { token: 'input-token', question: 'Where?' },
  }
  const sent: unknown[] = []
  const submit = async (input: unknown) => {
    sent.push(input)
    return { success: true }
  }
  const chat = {
    currentRun: async () => ({ run }),
    submitRunApproval: submit,
    submitRunInput: submit,
  } as unknown as Parameters<typeof respond>[0]
  const decide = (text: string, id = 'run') =>
    respond(
      chat,
      'conversation',
      async (q) => {
        expect(q).not.toContain('-token')
        return text
      },
      id,
    )
  expect(await decide('yes', 'different')).toBe(false)
  await expect(decide('')).rejects.toThrow()
  await decide('no')
  await decide('yes')
  run.status = 'waiting_for_input'
  await decide('Here')
  const common = { conversationId: 'conversation', agentRunId: 'run' }
  expect(sent).toEqual([
    { ...common, token: 'approval-token', approved: false },
    { ...common, token: 'approval-token', approved: true },
    { ...common, token: 'input-token', text: 'Here' },
  ])
})
test('local operations enforce approval, bounds, link checks and revisions', async () => {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'overlay-test-')))
  try {
    const path = join(root, 'file')
    await writeFile(path, 'original')
    await symlink(path, join(root, 'link'))
    const yes = localAccess(root, async () => 'yes')
    const no = localAccess(root, async () => 'no')
    await expect(no('exec', { command: 'true' })).rejects.toThrow('denied')
    await expect(no('read', { path })).rejects.toThrow('denied')
    await expect(yes('read', { path: '../outside' })).rejects.toThrow('outside')
    await expect(yes('read', { path: 'link', maxBytes: 10 })).rejects.toThrow()
    const bytes = Buffer.from('new').toString('base64')
    expect(await yes('write', { path, bytes, expectedRevision: 'old' })).toBe(false)
    expect(await readFile(path, 'utf8')).toBe('original')
    expect(
      await yes('write', { path, bytes, expectedRevision: createHash('sha256').update('original').digest('hex') }),
    ).toBe(true)
    expect(await yes('read', { path, maxBytes: 3 })).toEqual({ bytes, totalBytes: 3 })
    expect(
      await yes('exec', { command: 'test -z "$OPENAI_API_KEY$OVERLAY_TOKEN"', timeoutMs: 2000 }),
    ).toMatchObject({ exitCode: 0 })
  } finally {
    await rm(root, { recursive: true })
  }
})

test('terminal questions use web choices, optional skips and answer formatting', async () => {
  const choices = [{ label: 'Amber' }, { label: 'Jade', description: 'Green' }]
  const question = { prompt: 'Which label?', choices }
  const encoded = encodeRunQuestions([question])
  expect(await answerQuestions(encoded, async prompt => {
    expect(prompt).toContain('2. Jade — Green')
    expect(prompt).not.toContain('overlayRunQuestions')
    return '2'
  })).toBe('Jade')
  await expect(answerQuestions(encoded, async () => '3')).rejects.toThrow('pending')
  await expect(answerQuestions(encoded, async () => '')).rejects.toThrow('pending')
  const replies = ['2,1', '', 'Blue']
  const batch = encodeRunQuestions([
    { ...question, multiple: true },
    { prompt: 'Add a comment?', optional: true },
    { ...question, allowCustomAnswer: true },
  ])
  expect(await answerQuestions(batch, async () => replies.shift()!)).toBe(
    'Which label?\nJade, Amber\n\nAdd a comment?\n(skipped)\n\nWhich label?\nBlue',
  )
})

test('preview transport confines deployment access to the matching PR API', async () => {
  const { previewTransport } = await import('./preview')
  const dir = await mkdtemp(join(tmpdir(), 'preview-'))
  const path = join(dir, 'access')
  const origin = 'https://pr-123.preview.overlay.works'
  try {
    await writeFile(path, JSON.stringify({ origin, jwt: 'dummy.jwt' }))
    const send = await previewTransport(origin, path, async (_url, init) => {
      expect(new Headers(init?.headers).get('cookie')).toBe('overlay_session=fake; _vercel_jwt=dummy.jwt')
      expect(init?.redirect).toBe('error')
      return new Response()
    })
    await send(origin + '/api/mcp', { headers: { cookie: 'overlay_session=fake' } })
    expect(() => send('https://overlay.works/api/mcp')).toThrow()
    expect(() => send(origin + '/other')).toThrow()
    await expect(previewTransport('https://pr-456.preview.overlay.works', path)).rejects.toThrow()
    await expect(previewTransport('https://overlay.works', path)).rejects.toThrow()
  } finally {
    await rm(dir, { recursive: true })
  }
})
