import assert from 'node:assert/strict'
import test from 'node:test'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { ToolApproval } from './tool-approval'

;(globalThis as typeof globalThis & { React: typeof React }).React = React

const exec = { id: 'a', toolName: 'computer_exec', input: { command: 'npm test' } }
const type = { id: 'b', toolName: 'computer_input', input: { action: 'type', text: 'hello' } }
const render = (props: Partial<Parameters<typeof ToolApproval>[0]>) =>
  renderToStaticMarkup(<ToolApproval requests={[exec]} onDecideAll={() => {}} {...props} />)

test('one action asks once and shows the command without opening anything', () => {
  const html = render({ onDecide: () => {} })
  assert.match(html, /Run a command\?/)
  assert.match(html, /<pre[^>]*>npm test<\/pre>/)
  assert.doesNotMatch(html, /<details|computer_exec|aria-label="Approve:/)
  assert.ok(html.indexOf('>Approve<') < html.indexOf('>Deny<'))
})

test('several actions share one card, and can be decided alone only where the run allows it', () => {
  const alone = render({ requests: [exec, type], onDecide: () => {} })
  assert.equal(alone.match(/data-slot="confirmation"/g)?.length, 1)
  assert.match(alone, /Approve 2 actions\?/)
  assert.match(alone, /aria-label="Approve: Run a command"/)
  assert.match(alone, /aria-label="Deny: Type on the computer"/)
  const together = render({ requests: [exec, type] })
  assert.match(together, />Approve all</)
  assert.doesNotMatch(together, /aria-label="Approve:/)
})

test('a title given by the run keeps the action’s own title, and a status replaces every button', () => {
  assert.match(render({ title: 'Approval needed' }), /Approval needed[\s\S]*Run a command/)
  assert.doesNotMatch(render({ requests: [exec, type], onDecide: () => {}, status: 'Decision sent' }), /<button/)
})
