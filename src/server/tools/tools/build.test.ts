import assert from 'node:assert/strict'
import test from 'node:test'
import { asSchema, type ToolSet } from 'ai'
import { DRIVER_VERSION, type SandboxInstance } from '@overlay/sandbox-runtime'
import { getOverlayServerContext } from '@/server/bootstrap'
import { buildOverlayToolSet } from './build'
import { executeComputerActionWithApproval, executeComputerActionWithTakeover } from './overlay-executes'

function buildTestTools() {
  return buildOverlayToolSet({
    userId: 'user-test',
    serverSecret: 'secret-test',
    baseUrl: 'http://localhost:3000',
    allowedToolIds: [],
    memoryEnabled: true,
  })
}

async function assertGatewayCompatibleToolSet(toolSet: ToolSet) {
  const violations: string[] = []
  for (const [toolName, toolDef] of Object.entries(toolSet)) {
    const schema = await asSchema(toolDef.inputSchema).jsonSchema as {
      anyOf?: unknown
      oneOf?: unknown
      type?: unknown
    }
    if (schema.type !== 'object') violations.push(`${toolName}:root_type_${String(schema.type)}`)
    if (schema.anyOf) violations.push(`${toolName}:root_anyOf`)
    if (schema.oneOf) violations.push(`${toolName}:root_oneOf`)
  }
  assert.deepEqual(violations, [])
}

test('present_generated_ui exposes a Gateway-compatible object schema', async () => {
  const tools = buildTestTools()
  const schema = await asSchema(tools.present_generated_ui.inputSchema).jsonSchema as {
    anyOf?: unknown
    oneOf?: unknown
    type?: unknown
  }

  assert.equal(schema.type, 'object')
  assert.equal(schema.anyOf, undefined)
  assert.equal(schema.oneOf, undefined)
})

test('present_generated_ui still validates variant-specific required fields', async () => {
  const tools = buildTestTools()
  const inputSchema = tools.present_generated_ui.inputSchema as {
    safeParse(input: unknown): { success: boolean }
  }

  assert.equal(inputSchema.safeParse({ kind: 'draft.email', body: 'Missing subject' }).success, false)
  assert.equal(inputSchema.safeParse({ kind: 'draft.text', body: 'Draft body' }).success, true)
  assert.equal(inputSchema.safeParse({
    kind: 'draft.text',
    title: 'Landing page',
    body: '<!DOCTYPE html>\n<html><body>Hello</body></html>',
  }).success, false)
})

test('computer screenshot returns image content and computer input validates action variants', () => {
  const tools = buildOverlayToolSet({
    userId: 'user-test',
    serverSecret: 'secret-test',
    baseUrl: 'http://localhost:3000',
    memoryEnabled: true,
  })
  const screenshot = tools.computer_screenshot as unknown as {
    toModelOutput(args: {
      output: { success: boolean; width?: number; height?: number; image?: Uint8Array; error?: string }
    }): unknown
  }
  const image = new Uint8Array([137, 80, 78, 71])
  assert.deepEqual(screenshot.toModelOutput({
    output: { success: true, width: 640, height: 360, image },
  }), {
    type: 'content',
    value: [
      { type: 'text', text: 'Screenshot captured at 640 by 360 pixels.' },
      { type: 'file', data: { type: 'data', data: image }, mediaType: 'image/png' },
    ],
  })

  const inputSchema = tools.computer_input.inputSchema as {
    safeParse(input: unknown): { success: boolean }
  }
  assert.equal(inputSchema.safeParse({ action: 'click', x: 10, y: 20 }).success, true)
  assert.equal(inputSchema.safeParse({ action: 'click', x: 10, y: 20, confirm: true }).success, true)
  assert.equal(inputSchema.safeParse({ action: 'double_click', x: 10, y: 20, confirm: true }).success, true)
  assert.equal(inputSchema.safeParse({ action: 'right_click', x: 10, y: 20, confirm: true }).success, true)
  assert.equal(inputSchema.safeParse({ action: 'type' }).success, false)

  const browser = tools.computer_browser as unknown as {
    description: string
    inputSchema: { safeParse(input: unknown): { success: boolean } }
    toModelOutput(args: { output: { success: boolean; text?: string; error?: string } }): unknown
  }
  assert.match(browser.description, /stale_browser_ref.*no action occurred/)
  assert.match(browser.description, /fresh snapshot after page changes/)
  assert.match(browser.description, /local HTML.*verified HTTP\(S\).*file:\/\/.*unsupported/)
  assert.equal(browser.inputSchema.safeParse({ action: 'navigate', url: 'https://example.test/' }).success, true)
  assert.equal(browser.inputSchema.safeParse({ action: 'navigate', url: 'file:///etc/passwd' }).success, false)
  assert.equal(browser.inputSchema.safeParse({ action: 'click' }).success, false)
  assert.deepEqual(browser.toModelOutput({
    output: { success: true, text: 'URL: https://example.test/\nTitle: Example' },
  }), {
    type: 'text',
    value: 'URL: https://example.test/\nTitle: Example',
  })

  const openUrl = tools.computer_open_url as unknown as {
    description: string
    inputSchema: { safeParse(input: unknown): { success: boolean } }
  }
  assert.match(openUrl.description, /local HTML.*verified HTTP\(S\).*file:\/\/.*unsupported/)
  assert.equal(openUrl.inputSchema.safeParse({ url: 'https://example.test/' }).success, true)
  assert.equal(openUrl.inputSchema.safeParse({ url: 'file:///etc/passwd' }).success, false)
})

test('binary publication requires both the computer-publication and write-file grants', () => {
  const withoutFileGrant = buildOverlayToolSet({
    userId: 'user-test',
    baseUrl: 'http://localhost:3000',
    allowedToolIds: ['computer_publish_file'],
  })
  const withBothGrants = buildOverlayToolSet({
    userId: 'user-test',
    baseUrl: 'http://localhost:3000',
    allowedToolIds: ['computer_publish_file', 'write_file'],
  })
  assert.equal(withoutFileGrant.computer_publish_file, undefined)
  assert.ok(withBothGrants.computer_publish_file)
})

test('computer_browser typing in durable personal runs requires approval', async () => {
  const tools = buildOverlayToolSet({
    userId: 'user-test',
    baseUrl: 'http://localhost:3000',
    allowedToolIds: ['computer_browser'],
    computerApprovalContext: 'work',
  })
  const browser = tools.computer_browser as unknown as {
    needsApproval?: (input: unknown, options: unknown) => boolean | Promise<boolean>
  }

  assert.equal(typeof browser.needsApproval, 'function')
  assert.equal(await browser.needsApproval?.({
    action: 'type',
    ref: 'ref-1',
    text: 'hello',
    submit: true,
  }, {}), true)
})

test('computer_recording asks before a public link and nothing else', async () => {
  const tools = buildOverlayToolSet({
    userId: 'user-test',
    baseUrl: 'http://localhost:3000',
    allowedToolIds: ['computer_recording', 'write_file'],
    computerApprovalContext: 'work',
  })
  const recording = tools.computer_recording as unknown as {
    needsApproval?: (input: unknown, options: unknown) => boolean | Promise<boolean>
  }
  assert.equal(typeof recording.needsApproval, 'function')
  const id = 'r-000000000000'
  assert.equal(await recording.needsApproval?.({ action: 'stop', id, public: true }, {}), true)
  assert.equal(await recording.needsApproval?.({ action: 'stop', id }, {}), false)
  assert.equal(await recording.needsApproval?.({ action: 'start' }, {}), false)
  assert.equal(await recording.needsApproval?.({ action: 'annotate', id, label: 'Saved' }, {}), false)
})

test('computer_recording fails closed for a public link where no one can approve it', async () => {
  const tools = buildOverlayToolSet({
    userId: 'user-test',
    baseUrl: 'http://localhost:3000',
    allowedToolIds: ['computer_recording', 'write_file'],
  })
  const recording = tools.computer_recording as unknown as {
    execute: (input: unknown, options: unknown) => Promise<unknown>
    needsApproval?: unknown
  }
  assert.equal(recording.needsApproval, undefined)
  assert.deepEqual(await recording.execute({ action: 'stop', id: 'r-000000000000', public: true }, {}), {
    success: false,
    error: 'approval_required',
    message: "This action needs approval. Review it in personal chat with a connected Computer, or set this agent's Permissions to Auto.",
  })
  // A private stop goes straight to the computer (which fails here only because the test has no workspace).
  assert.deepEqual(await recording.execute({ action: 'stop', id: 'r-000000000000' }, {}), {
    success: false,
    error: 'Computers need a workspace context.',
  })
})

test('typing into a terminal asks every time, and fails closed where no one can approve it', async () => {
  const build = (extra: Partial<Parameters<typeof buildOverlayToolSet>[0]> = {}) => buildOverlayToolSet({
    userId: 'user-test', baseUrl: 'http://localhost:3000', allowedToolIds: ['computer_terminal'], ...extra,
  }).computer_terminal as unknown as {
    execute: (input: unknown, options: unknown) => Promise<{ error?: string }>
    needsApproval?: (input: unknown, options: unknown) => boolean | Promise<boolean>
  }
  const write = { action: 'write', id: 't-000000000000', text: 'y', submit: true, inputOffset: 0 }
  assert.equal(await build({ computerApprovalContext: 'work' }).needsApproval?.(write, {}), true)
  assert.equal(await build({ computerApprovalContext: 'work', approvalMode: 'auto' }).needsApproval?.(write, {}), false)
  assert.equal((await build().execute(write, {})).error, 'approval_required')
  assert.equal((await build().execute({ action: 'read', id: write.id, waitMs: 10 }, {})).error, 'Computers need a workspace context.')
})

test('computer reads take a line range, edits need a revision, and viewed images reach the model as images', async () => {
  const tools = buildOverlayToolSet({
    userId: 'user-test', baseUrl: 'http://localhost:3000',
    allowedToolIds: ['computer_read_file', 'computer_edit_file', 'computer_view_image'],
  }) as ToolSet
  const valid = async (name: string, input: unknown) => (await asSchema(tools[name]!.inputSchema).validate!(input)).success
  const read = await asSchema(tools.computer_read_file!.inputSchema).validate!({ path: '/a', startLine: 2, lineCount: 5, target: 'local' })
  assert.deepEqual(read.success && read.value, { path: '/a', startLine: 2, lineCount: 5, target: 'local' })
  const edits = [{ oldText: 'a', newText: 'b' }]
  assert.equal(await valid('computer_edit_file', { path: '/a', expectedRevision: 'a'.repeat(64), edits }), true)
  assert.equal(await valid('computer_edit_file', { path: '/a', edits }), false)
  assert.equal(await valid('computer_edit_file', { path: 'a', expectedRevision: 'a'.repeat(64), edits }), false)
  assert.equal(tools.computer_edit_file!.needsApproval, undefined)

  const image = new Uint8Array([1, 2, 3])
  const output = { success: true, path: '/a.png', width: 4, height: 5, mediaType: 'image/png', image }
  assert.deepEqual(await tools.computer_view_image!.toModelOutput!({ output, input: {}, toolCallId: 'v' } as never), {
    type: 'content',
    value: [
      { type: 'text', text: '/a.png: 4 by 5 pixels.' },
      { type: 'file', data: { type: 'data', data: image }, mediaType: 'image/png' },
    ],
  })
  assert.deepEqual(await tools.computer_view_image!.toModelOutput!({ output: { success: false, error: 'No file' }, input: {}, toolCallId: 'v' } as never),
    { type: 'text', value: 'No file' })
})

test('copying a file from Files to a computer needs the read_file grant and exactly one source', async () => {
  const build = (allowedToolIds: string[]) => (buildOverlayToolSet({ userId: 'user-test', baseUrl: 'http://localhost:3000', allowedToolIds }) as ToolSet).computer_write_file!
  const run = async (write: ReturnType<typeof build>, input: unknown) => {
    const parsed = await asSchema(write.inputSchema).validate!(input)
    assert.ok(parsed.success)
    return await write.execute!(parsed.value as never, { toolCallId: 'w', messages: [] } as never) as { success: boolean; error?: string }
  }
  const both = build(['computer_write_file', 'read_file'])
  assert.match(both.description!, /fileId/)
  assert.equal((await run(both, { path: '/a' })).error, 'Pass either contents or fileId.')
  assert.equal((await run(both, { path: '/a', contents: 'x', fileId: 'f' })).error, 'Pass either contents or fileId.')
  assert.equal((await run(both, { path: 'a', fileId: 'f' })).error, 'Use an absolute path on the computer.')
  const writeOnly = build(['computer_write_file'])
  assert.doesNotMatch(writeOnly.description!, /fileId/)
  assert.equal((await run(writeOnly, { path: '/a', fileId: 'f' })).error, 'Pass contents.')
})

test('computer input fails closed before operate for typing while scroll still operates', async () => {
  const tools = buildOverlayToolSet({
    userId: 'user-test',
    baseUrl: 'http://localhost:3000',
    allowedToolIds: ['computer_input'],
  })
  const computerInput = tools.computer_input as unknown as {
    execute: (input: unknown, options: unknown) => Promise<unknown>
    needsApproval?: unknown
  }
  assert.equal(computerInput.needsApproval, undefined)
  assert.deepEqual(await computerInput.execute({ action: 'type', text: 'hello' }, {}), {
    success: false,
    error: 'approval_required',
    message: "This action needs approval. Review it in personal chat with a connected Computer, or set this agent's Permissions to Auto.",
  })

  let operateCalls = 0
  const operate = async () => {
    operateCalls += 1
    return { success: true }
  }

  const typing = await executeComputerActionWithApproval(
    {},
    'computer_input',
    { action: 'type', text: 'hello' },
    operate,
  )
  assert.deepEqual(typing, {
    success: false,
    error: 'approval_required',
    message: "This action needs approval. Review it in personal chat with a connected Computer, or set this agent's Permissions to Auto.",
  })
  assert.equal(operateCalls, 0)

  const scrolling = await executeComputerActionWithApproval(
    {},
    'computer_input',
    { action: 'scroll', direction: 'down', amount: 2 },
    operate,
  )
  assert.deepEqual(scrolling, { success: true })
  assert.equal(operateCalls, 1)
})

test('Auto automation runs computer typing and exec without approval_required', async () => {
  const options = {
    approvalMode: 'auto' as const,
    computerApprovalContext: 'automation' as const,
  }
  const calls: string[] = []
  const computerType = await executeComputerActionWithApproval(
    options,
    'computer_input',
    { action: 'type', text: 'hello' },
    async () => {
      calls.push('computer_input')
      return { success: true }
    },
  )
  const computerExec = await executeComputerActionWithApproval(
    options,
    'computer_exec',
    { command: 'printf hello' },
    async () => {
      calls.push('computer_exec')
      return { success: true }
    },
  )
  assert.deepEqual(computerType, { success: true })
  assert.deepEqual(computerExec, { success: true })
  assert.deepEqual(calls, ['computer_input', 'computer_exec'])
})

test('computer input preserves a driver approval_required result for the model', async () => {
  const result = await executeComputerActionWithApproval(
    { computerApprovalContext: 'work' },
    'computer_input',
    { action: 'click', confirm: true },
    async () => ({
      success: false,
      error: 'approval_required',
      label: 'Delete account',
      message: 'This click may post, send, buy, or delete something.',
    }),
  )
  assert.deepEqual(result, {
    success: false,
    error: 'approval_required',
    label: 'Delete account',
    message: 'This click may post, send, buy, or delete something.',
  })
})

test('Computer maintenance conflicts return a clear busy tool error', async () => {
  const previousNextPhase = process.env.NEXT_PHASE
  process.env.NEXT_PHASE = 'phase-production-build'
  let context: ReturnType<typeof getOverlayServerContext>
  try {
    context = getOverlayServerContext()
  } finally {
    if (previousNextPhase === undefined) delete process.env.NEXT_PHASE
    else process.env.NEXT_PHASE = previousNextPhase
  }
  const originalComputerService = context.computerService
  const originalWorkspaceService = context.workspaceService
  const computer = { id: 'computer-1', name: 'Computer', controlledByUserId: undefined }
  context.workspaceService = {
    ...originalWorkspaceService,
    listForUser: async () => [{
      workspace: { id: 'ws-1' },
      principal: { id: 'principal-1' },
      membership: { role: 'member' },
    }],
  } as unknown as typeof context.workspaceService
  context.computerService = {
    ...originalComputerService,
    getForOwner: async () => computer,
    withOwnerOperation: async () => {
      throw new Error('COMPUTER_MAINTENANCE_IN_PROGRESS')
    },
  } as unknown as typeof context.computerService

  try {
    const tools = buildOverlayToolSet({
      userId: 'user-test',
      workspaceId: 'ws-1',
      baseUrl: 'http://localhost:3000',
      allowedToolIds: ['computer_input'],
    })
    const computerInput = tools.computer_input as unknown as {
      execute: (input: unknown, options: unknown) => Promise<unknown>
    }

    assert.deepEqual(await computerInput.execute({ action: 'click', x: 10, y: 20 }, {}), {
      success: false,
      error: 'computer_busy',
      message: 'The Computer is busy with another action. Wait a moment and try again.',
    })
  } finally {
    context.computerService = originalComputerService
    context.workspaceService = originalWorkspaceService
  }
})

test('computer takeover blocks input but keeps screenshot and browser snapshot available', async () => {
  let operateCalls = 0
  const operate = async () => {
    operateCalls += 1
    return { success: true }
  }

  const click = await executeComputerActionWithTakeover(
    'user-1',
    'computer_input',
    { action: 'click', x: 5, y: 5 },
    operate,
  )
  assert.deepEqual(click, {
    success: false,
    error: 'user_in_control',
    message: 'The user has taken control of this Computer. Wait for them to hand it back, then take a new screenshot or snapshot before continuing.',
  })
  assert.equal(operateCalls, 0)

  assert.deepEqual(await executeComputerActionWithTakeover('user-1', 'computer_screenshot', {}, operate), { success: true })
  assert.equal(operateCalls, 1)
  assert.deepEqual(
    await executeComputerActionWithTakeover('user-1', 'computer_browser', { action: 'snapshot' }, operate),
    { success: true },
  )
  assert.equal(operateCalls, 2)
  for (const action of ['console', 'network', 'viewport']) {
    const blocked = await executeComputerActionWithTakeover('user-1', 'computer_browser', { action }, operate)
    assert.equal('error' in blocked && blocked.error, 'user_in_control', action)
  }
  assert.equal(operateCalls, 2)
})

test('computer_input click resolves its computer once', async () => {
  const previousNextPhase = process.env.NEXT_PHASE
  process.env.NEXT_PHASE = 'phase-production-build'
  let context: ReturnType<typeof getOverlayServerContext>
  try {
    context = getOverlayServerContext()
  } finally {
    if (previousNextPhase === undefined) delete process.env.NEXT_PHASE
    else process.env.NEXT_PHASE = previousNextPhase
  }
  const originalComputerService = context.computerService
  const originalWorkspaceService = context.workspaceService
  let getForOwnerCalls = 0
  let failInput = false
  let requireClickApproval = false
  const computer = { id: 'computer-1', name: 'Computer', controlledByUserId: undefined }
  const instance = {
    capabilities: { desktop: true },
    runCommand: async (request: { args?: string[] }) => {
      const driverRequest = JSON.parse(request.args?.at(-1) ?? '{}') as { command?: string }
      const inputFailed = failInput && driverRequest.command === 'click'
      const clickApprovalRequired = requireClickApproval && driverRequest.command === 'click'
      const stdout = driverRequest.command === 'capabilities'
        ? JSON.stringify({
            version: DRIVER_VERSION,
            display: ':0',
            screen: { width: 1280, height: 720 },
            input: true,
            screenshot: true,
            missing: [],
          })
        : inputFailed
          ? JSON.stringify({
              error: {
                code: 'desktop_driver_failed',
                message: 'The desktop input command failed.',
                detail: {
                  exit: 7,
                  subcommand: 'click',
                  stderr: 'input device unavailable',
                },
              },
            })
          : clickApprovalRequired
            ? JSON.stringify({
                success: false,
                error: 'approval_required',
                label: 'Post',
                message: 'This click may post, send, buy, or delete something. Call computer_input click again with confirm: true to ask the user for approval.',
              })
          : JSON.stringify({ success: true })
      return {
        wait: async () => ({
          commandId: 'command-1',
          exitCode: inputFailed ? 1 : 0,
          stdout,
          stderr: '',
          startedAt: 0,
          endedAt: 1,
        }),
      }
    },
  } as unknown as SandboxInstance
  context.workspaceService = {
    ...originalWorkspaceService,
    listForUser: async () => [{
      workspace: { id: 'ws-1' },
      principal: { id: 'principal-1' },
      membership: { role: 'member' },
    }],
  } as unknown as typeof context.workspaceService
  context.computerService = {
    ...originalComputerService,
    getForOwner: async () => {
      getForOwnerCalls += 1
      return computer
    },
    withOwnerOperation: async ({ operation }: {
      operation: (current: typeof computer, sandbox: SandboxInstance) => Promise<unknown>
    }) => await operation(computer, instance),
  } as unknown as typeof context.computerService

  try {
    const tools = buildOverlayToolSet({
      userId: 'user-test',
      workspaceId: 'ws-1',
      baseUrl: 'http://localhost:3000',
      allowedToolIds: ['computer_input'],
    })
    const computerInput = tools.computer_input as unknown as {
      execute: (input: unknown, options: unknown) => Promise<unknown>
    }

    assert.deepEqual(await computerInput.execute({ action: 'click', x: 10, y: 20 }, {}), {
      success: true,
      acknowledgement: 'click completed.',
    })
    assert.equal(getForOwnerCalls, 1)

    requireClickApproval = true
    assert.deepEqual(await computerInput.execute({ action: 'click', x: 10, y: 20 }, {}), {
      success: false,
      error: 'approval_required',
      label: 'Post',
      message: 'This click may post, send, buy, or delete something. Call computer_input click again with confirm: true to ask the user for approval.',
    })
    assert.equal(getForOwnerCalls, 2)

    requireClickApproval = false
    failInput = true
    assert.deepEqual(await computerInput.execute({ action: 'click', x: 10, y: 20 }, {}), {
      success: false,
      error: 'The desktop input command failed.',
      code: 'desktop_driver_failed',
      detail: {
        exit: 7,
        subcommand: 'click',
        stderr: 'input device unavailable',
      },
    })
    assert.equal(getForOwnerCalls, 3)
  } finally {
    context.computerService = originalComputerService
    context.workspaceService = originalWorkspaceService
  }
})

test('Overlay tools expose Gateway-compatible input schemas', async () => {
  await assertGatewayCompatibleToolSet(buildOverlayToolSet({
    userId: 'user-test',
    serverSecret: 'secret-test',
    baseUrl: 'http://localhost:3000',
    memoryEnabled: true,
  }))
})

test('create_note requires a non-empty title', () => {
  const tools = buildOverlayToolSet({
    userId: 'user-test',
    baseUrl: 'http://localhost:3000',
    allowedToolIds: ['create_note'],
  })
  const inputSchema = tools.create_note.inputSchema as {
    safeParse(input: unknown): { success: boolean }
  }

  assert.equal(inputSchema.safeParse({ content: 'Markdown body' }).success, false)
  assert.equal(inputSchema.safeParse({ title: '   ', content: 'Markdown body' }).success, false)
  assert.equal(inputSchema.safeParse({ title: 'Note title', content: 'Markdown body' }).success, true)
})

test('present_generated_ui accepts a bounded conversational questionnaire without permission fields', () => {
  const inputSchema = buildTestTools().present_generated_ui.inputSchema as {
    safeParse(input: unknown): { success: boolean }
  }
  const question = { kind: 'questionnaire', prompt: 'Which focus?', choices: [{ id: 'research', label: 'Research' }], multiple: true }
  assert.equal(inputSchema.safeParse(question).success, true)
  assert.equal(inputSchema.safeParse({ ...question, prompt: '' }).success, false)
  assert.equal(inputSchema.safeParse({ ...question, approveExecution: true }).success, false)
})

test('present_generated_ui returns bounded repair details for invalid generated UI input', async () => {
  const execute = (buildTestTools().present_generated_ui as unknown as {
    execute(input: unknown): Promise<Record<string, unknown>>
  }).execute
  const result = await execute({
    kind: 'questionnaire',
    prompt: 'Which focus?',
    choices: [{ id: 'same', label: 'One' }, { id: 'same', label: 'Two' }],
  })
  assert.equal(result.success, false)
  assert.equal(result.code, 'tool_validation_failure')
  assert.deepEqual(result.issues, [{
    path: 'generatedUi',
    code: 'normalization_failed',
    message: 'The payload could not be normalized to an allowed generated UI card.',
  }])
  assert.match(String(result.hint), /harness_report_blocker/)
})

test('present_generated_ui schema failures include bounded issue paths without echoing payloads', async () => {
  const execute = (buildTestTools().present_generated_ui as unknown as {
    execute(input: unknown): Promise<Record<string, unknown>>
  }).execute
  const result = await execute({ kind: 'draft.email', body: 'Draft text', privateMarker: 'do-not-echo' })
  assert.equal(result.success, false)
  assert.equal(result.code, 'tool_validation_failure')
  assert.ok(Array.isArray(result.issues))
  assert.ok((result.issues as Array<{ path: string }>).some(issue => issue.path === 'subject'))
  assert.ok(!(JSON.stringify(result).includes('do-not-echo')))
})

test('computer_ui asks before typing, keys and confirmed clicks, and fails closed where no one can approve it', async () => {
  const build = (extra: Partial<Parameters<typeof buildOverlayToolSet>[0]> = {}) => buildOverlayToolSet({
    userId: 'user-test', baseUrl: 'http://localhost:3000', allowedToolIds: ['computer_ui'], ...extra,
  }).computer_ui as unknown as {
    description: string
    inputSchema: { safeParse(input: unknown): { success: boolean } }
    execute: (input: unknown, options: unknown) => Promise<unknown>
    needsApproval?: (input: unknown, options: unknown) => boolean | Promise<boolean>
  }
  const ui = build({ computerApprovalContext: 'work' })
  assert.match(ui.description, /snapshot/)
  assert.match(ui.description, /computer_screenshot and computer_input only when the tree/)
  const ref = '@s1:e4'
  for (const [input, expected] of [
    [{ action: 'snapshot', app: 'Finder' }, false],
    [{ action: 'click', ref }, false],
    [{ action: 'scroll', ref, direction: 'down', amount: 2 }, false],
    [{ action: 'click', ref, confirm: true }, true],
    [{ action: 'toggle', ref, confirm: true }, true],
    [{ action: 'type', ref, text: 'hi' }, true],
    [{ action: 'set_value', ref, value: 'hi' }, true],
    [{ action: 'press', keys: 'return', target: 'local' }, true],
  ] as const) assert.equal(await ui.needsApproval?.(input, {}), expected, JSON.stringify(input))
  assert.equal(await build({ computerApprovalContext: 'work', approvalMode: 'auto' }).needsApproval?.({ action: 'type', ref, text: 'hi' }, {}), false)
  assert.equal(ui.inputSchema.safeParse({ action: 'click', ref: '@e4' }).success, false)
  assert.equal(ui.inputSchema.safeParse({ action: 'snapshot', target: 'local' }).success, true)

  const unattended = build()
  assert.equal(unattended.needsApproval, undefined)
  assert.deepEqual(await unattended.execute({ action: 'type', ref, text: 'hi' }, {}), {
    success: false,
    error: 'approval_required',
    message: "This action needs approval. Review it in personal chat with a connected Computer, or set this agent's Permissions to Auto.",
  })
})

test('computer_ui on a cloud Computer says it is not available there, without looking one up', async () => {
  const ui = buildOverlayToolSet({
    userId: 'user-test', workspaceId: 'ws-1', baseUrl: 'http://localhost:3000', allowedToolIds: ['computer_ui'], computerApprovalContext: 'work',
  }).computer_ui as unknown as { execute: (input: unknown, options: unknown) => Promise<{ success: boolean; error?: string; message?: string }> }
  const result = await ui.execute({ action: 'snapshot', target: 'cloud' }, {})
  assert.equal(result.success, false)
  assert.equal(result.error, 'not_available_here')
  assert.match(String(result.message), /only on the user's own Mac/)
})
