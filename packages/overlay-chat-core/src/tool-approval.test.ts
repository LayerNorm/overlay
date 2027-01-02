import assert from 'node:assert/strict'
import test from 'node:test'
import { describeToolApproval, visibleText } from './tool-approval'

test('a command is shown whole and unredacted, with everything else it receives', () => {
  const command = `API_KEY=abc ${'x'.repeat(500)}\nrm -rf build`
  assert.deepEqual(describeToolApproval('computer_exec', { command, cwd: '/work', timeoutMs: 60_000, target: 'local', extra: { a: 1 } }), {
    title: 'Run a command',
    code: command,
    details: [
      { label: 'Folder', value: '/work' },
      { label: 'Time limit', value: '60 seconds' },
      { label: 'Computer', value: 'local' },
      { label: 'Extra', value: '{"a":1}' },
    ],
  })
})

test('titles say the action, and only what they say is left out', () => {
  assert.deepEqual(describeToolApproval('computer_browser', { action: 'type', text: 'hello' }),
    { title: 'Type in the agent’s browser', details: [{ label: 'Text', value: 'hello' }] })
  assert.deepEqual(describeToolApproval('chrome_browser', { action: 'click', ref: 'e1', confirm: true }),
    { title: 'Click in your Chrome', details: [{ label: 'Ref', value: 'e1' }] })
  const upload = describeToolApproval('chrome_browser', { action: 'upload_file', ref: 'e1', fileId: 'f1', fileName: 'Taxes.pdf' })
  assert.equal(upload.title, 'Upload a file in your Chrome')
  assert.ok(upload.details.some((detail) => detail.value === 'Taxes.pdf'))
  assert.equal(describeToolApproval('computer_terminal', { action: 'start', command: 'npm run dev' }).code, 'npm run dev')
  assert.equal(describeToolApproval('computer_recording', { action: 'stop', public: true }).title, 'Make the screen recording public')
  assert.deepEqual(describeToolApproval('computer_browser', { action: 'unknown', x: 1 }),
    { title: 'Use computer_browser', details: [{ label: 'Action', value: 'unknown' }, { label: 'X', value: '1' }] })
})

test('text typed into a terminal says when it presses Enter, and shows every new line', () => {
  const write = (text: string, submit: boolean) => describeToolApproval('computer_terminal', { action: 'write', id: 't-1', text, submit, inputOffset: 0 })
  assert.deepEqual(write('yes', true), {
    title: 'Type into the terminal and press Enter',
    details: [{ label: 'Id', value: 't-1' }, { label: 'Text', value: '"yes"' }, { label: 'Input offset', value: '0' }],
  })
  assert.equal(write('yes', false).title, 'Type into the terminal')
  assert.equal(write('', true).title, 'Press Enter in the terminal')
  const hidden = write('y\n\n', false)
  assert.equal(hidden.title, 'Type into the terminal and press Enter')
  assert.equal(hidden.details[1]?.value, '"y\\n\\n"')
})

test('tools without their own title name the tool and show every input', () => {
  assert.equal(describeToolApproval('linear__create_issue', {}).title, 'Use create_issue from linear')
  assert.deepEqual(describeToolApproval('call_mcp_tool', { toolName: 'delete', arguments: { id: 7 } }).details,
    [{ label: 'Tool', value: 'delete' }, { label: 'Arguments', value: '{"id":7}' }])
  // A `command` input of any other tool is an ordinary input, not a shell command.
  assert.deepEqual(describeToolApproval('other', { command: 'x' }), { title: 'Use other', details: [{ label: 'Command', value: 'x' }] })
  assert.deepEqual(describeToolApproval('other', 'raw').details, [{ label: 'Input', value: 'raw' }])
  assert.deepEqual(describeToolApproval('other', { toString: 'x', '': false, constructor: null }).details.map(({ value }) => value),
    ['x', 'false', 'null'])
})

test('characters that could disguise an action are shown as codes', () => {
  const rightToLeft = String.fromCodePoint(0x202e)
  const invisible = String.fromCodePoint(0x200b)
  const tag = String.fromCodePoint(0xe0041)
  assert.equal(visibleText(`a${rightToLeft}b${invisible}c${tag}d\r`), 'a\\u{202e}b\\u{200b}c\\u{e0041}d\\u{d}')
  assert.equal(visibleText('one\n\ttwo é 日本'), 'one\n\ttwo é 日本')
  assert.equal(describeToolApproval('computer_exec', { command: `ls${rightToLeft}` }).code, 'ls\\u{202e}')
})

test('an approval for using apps says it covers the task, and shows every step', () => {
  const actions = [{ do: 'click', name: 'New message' }, { do: 'type', text: 'Hi\n' }, { do: 'key', keys: 'cmd+s' }]
  assert.deepEqual(describeToolApproval('computer_use', { app: 'Mail', intent: 'Writing a reply', actions }), {
    title: 'Use apps on the computer for this task, starting with Mail',
    details: [{ label: 'Intent', value: 'Writing a reply' }, { label: 'Steps', value: '1. click: name "New message"\n2. type: text "Hi\\n"\n3. key: keys "cmd+s"' }],
  })
  assert.equal(describeToolApproval('computer_use', { app: 'Mail', confirm: true, actions }).title, 'Do this in Mail')
  assert.equal(describeToolApproval('computer_use', { actions }).title, 'Use apps on the computer for this task')
  assert.equal(describeToolApproval('computer_use', { app: 'screen', actions }).title, 'Use apps on the computer for this task, starting with the screen')
  assert.match(describeToolApproval('computer_use', { app: 'A\u202e', actions }).title, /starting with A\\u\{202e\}$/)
})

test('public program approval discloses internet access and the whole program', () => {
  const source = 'print(1)\n'.repeat(200)
  const review = describeToolApproval('run_public_code', { language: 'python', source })
  assert.match(review.title, /internet access/)
  assert.deepEqual(review.program, { language: 'python', source })
  assert.deepEqual(review.details, [])
  const unusual = describeToolApproval('run_public_code', { source: 'a\u202eb', language: 'python', extra: 'visible' })
  assert.equal(unusual.program?.source, 'a\\u{202e}b')
  assert.equal(unusual.details[0]?.value, 'visible')
})

test('Gmail automation approval names the inbox, draft-only effect and owner preferences', () => {
  const input = { operation: 'enable', email: 'owner@example.org', instructions: 'Be concise' }
  const approval = describeToolApproval('gmail_draft_automation', input)
  assert.match(approval.title, /draft replies.*owner@example.org without sending/)
  assert.ok(approval.details.some(detail => detail.value === 'Be concise'))
  assert.match(describeToolApproval('gmail_draft_automation', { ...input, operation: 'pause' }).title, /Pause.*owner@example.org/)
})
