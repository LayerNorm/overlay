import assert from 'node:assert/strict'
import test from 'node:test'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { ToolApproval } from './tool-approval'

;(globalThis as typeof globalThis & { React: typeof React }).React = React

const exec = { id: 'a', toolName: 'computer_exec', input: { command: 'npm test' } }
const type = { id: 'b', toolName: 'computer_browser', input: { action: 'type', text: 'hello' } }
const render = (props: Partial<Parameters<typeof ToolApproval>[0]>) =>
  renderToStaticMarkup(<ToolApproval requests={[exec]} onDecideAll={() => {}} {...props} />)

test('one action is a closed tool row with its decision beside it', () => {
  const html = render({ onDecide: () => {} })
  assert.match(html, /data-slot="trace-collapsible-trigger"/)
  assert.match(html, /aria-expanded="false"/)
  assert.match(html, /Run a command\?/)
  assert.doesNotMatch(html, /npm test|computer_exec|data-slot="confirmation"|aria-label="Approve:/)
  assert.ok(html.indexOf('>Approve<') < html.indexOf('>Deny<'))
})

test('the decision buttons are outside the row’s trigger, so deciding never opens it', () => {
  const trigger = /<button[^>]*trace-collapsible-trigger[\s\S]*?<\/button>/.exec(render({}))?.[0] ?? ''
  assert.match(trigger, /Run a command\?/)
  assert.doesNotMatch(trigger, /Approve|Deny/)
})

test('several actions share one closed row with one decision for all', () => {
  const html = render({ requests: [exec, type], onDecide: () => {} })
  assert.equal(html.match(/data-slot="tool-approval"/g)?.length, 1)
  assert.match(html, /Approve 2 actions\?/)
  assert.match(html, />Approve all<[\s\S]*>Deny all</)
  assert.doesNotMatch(html, /npm test|hello/)
})

test('an action without inputs has nothing to open, and a status replaces the buttons', () => {
  assert.doesNotMatch(render({ requests: [{ id: 'c', toolName: 'linear__sync', input: {} }] }), /aria-expanded/)
  const decided = render({ requests: [exec, type], onDecide: () => {}, status: 'Decision sent' })
  assert.match(decided, /Decision sent/)
  assert.doesNotMatch(decided, />(Approve|Deny)( all)?</)
})

test('public code opens for inspection before approval even in a batch', () => {
  const program = { id: 'code', toolName: 'run_public_code', input: { language: 'python', source: 'print(42)' } }
  for (const requests of [[program], [exec, program]]) {
    const html = render({ requests })
    assert.match(html, /Run public code with internet access/)
    assert.match(html, /aria-expanded="true"/)
    assert.match(html, /print\(42\)/)
  }
})

test('long programs keep all source in a bounded keyboard-accessible preview', () => {
  const source = '  print("hi")\n'.repeat(150) + '  print(734)'
  const html = render({ requests: [{ id: 'long', toolName: 'run_public_code', input: { source, language: 'python' } }] })
  assert.match(html, /Python/)
  assert.match(html, /151 lines/)
  assert.match(html, /<pre[^>]*tabindex="0"[^>]*overflow-auto[^>]*max-h-34/i)
  assert.match(html, /Expand/)
  assert.match(html, /  print\(734\)/)
  assert.doesNotMatch(html, /<dt[^>]*>Source/)
})
