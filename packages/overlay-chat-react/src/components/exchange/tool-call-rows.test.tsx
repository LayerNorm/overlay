import assert from 'node:assert/strict'
import test from 'node:test'
import React from 'react'
import {renderToStaticMarkup} from 'react-dom/server'
import {buildAssistantVisualSequence, type ToolGroupItem} from '@overlay/chat-core'
import {ToolCallsCollapsedGroup, ToolSteps} from './tool-call-rows'

function markup(items: ToolGroupItem[]) {
  return renderToStaticMarkup(<ToolCallsCollapsedGroup items={items} />)
}

test('native terminal output belongs to its one running action', () => {
  const parts = [
    {type: 'tool-invocation', toolInvocation: {toolCallId: 'exec-1', toolName: 'remote_action', state: 'input-available', toolInput: {title: 'sleep 180'}}},
    {type: 'data-remote-agent-terminal', data: {key: 'exec-1', terminalId: 'exec-1', status: 'running', title: 'sleep 180', text: 'Retained output'}},
  ]
  const blocks = buildAssistantVisualSequence(parts).filter((block): block is ToolGroupItem => block.kind === 'tool' || block.kind === 'reasoning')
  assert.equal(blocks.length, 2, 'retain both the command and its terminal detail')
  assert.match(markup(blocks), /1 tool in progress/)
  assert.doesNotMatch(markup(blocks), /2 tools in progress/)
})

test('a completed action with an attached running terminal does not remain in progress', () => {
  const blocks = buildAssistantVisualSequence([
    {type: 'tool-invocation', toolInvocation: {toolCallId: 'finished', toolName: 'remote_action', state: 'output-available'}},
    {type: 'data-remote-agent-terminal', data: {key: 'finished', status: 'running', text: 'Retained output'}},
    {type: 'tool-invocation', toolInvocation: {toolCallId: 'live', toolName: 'remote_action', state: 'input-available'}},
    {type: 'data-remote-agent-terminal', data: {key: 'live', status: 'running'}},
    {type: 'data-remote-agent-status', data: {state: 'running'}},
  ]).filter((block): block is ToolGroupItem => block.kind === 'tool' || block.kind === 'reasoning')
  assert.match(markup(blocks), /2 tools · 1 running/)
  assert.match(markup(blocks.filter(block => block.key === 'finished')), /1 tool called/)
  assert.doesNotMatch(markup(blocks.filter(block => block.key === 'finished')), /in progress/)
})

test('completed terminal details count once, while distinct calls each count', () => {
  const items: ToolGroupItem[] = [
    {kind: 'tool', key: 'exec-1', name: 'remote_action', state: 'output-available'},
    {kind: 'tool', key: 'exec-1', name: 'remote_terminal', state: 'output-available'},
  ]
  assert.match(markup(items), /1 tool called/)
  assert.match(markup([...items, {kind: 'tool', key: 'exec-2', name: 'remote_action', state: 'output-available'}]), /2 tools called/)
  assert.match(markup(items.slice(1)), /1 tool called/, 'standalone terminal details remain visible work')
})


test('a cancelled single action and terminal detail use the singular completed label', () => {
  assert.match(markup([
    {kind: 'tool', key: 'exec-stop', name: 'remote_action', state: 'output-denied'},
    {kind: 'tool', key: 'exec-stop', name: 'remote_terminal', state: 'output-available'},
  ]), /1 tool called/)
})

test('mixed work reports the actual running count, including after an earlier interruption', () => {
  const items: ToolGroupItem[] = [
    {kind: 'tool', key: 'finished', name: 'remote_action', state: 'output-available'},
    {kind: 'tool', key: 'interrupted', name: 'remote_action', state: 'output-error'},
    {kind: 'tool', key: 'live', name: 'remote_action', state: 'input-available'},
    {kind: 'tool', key: 'live', name: 'remote_terminal', state: 'input-available'},
  ]
  assert.match(markup(items), /3 tools · 1 running/)
  assert.doesNotMatch(markup(items), /3 tools in progress/)
})

test('a long run of steps keeps the latest five in view and folds the earlier ones', () => {
  const items: ToolGroupItem[] = Array.from({length: 9}, (_, index) => ({kind: 'tool', key: `t${index}`, name: 'remote_action', state: 'output-available', toolInput: {title: `step ${index}`}}))
  const rows = (list: ToolGroupItem[]) => renderToStaticMarkup(<ToolSteps items={list} isStreaming={false} animateNew={false} />)
  assert.match(rows(items), /4 tools called/)
  assert.equal(rows(items).match(/data-state="done"/g)?.length, 6, 'five steps and the folded group')
  assert.doesNotMatch(rows(items.slice(0, 6)), /tools called/)
})

test('a running step shows moving dots and a finished one only its check', () => {
  const row = (state: string) => renderToStaticMarkup(<ToolSteps items={[{kind: 'tool', key: 'a', name: 'read_file', state}]} isStreaming animateNew={false} />)
  assert.match(row('input-available'), /data-working-orb="searching"/)
  assert.match(row('input-available'), /step-shimmer/)
  assert.doesNotMatch(row('output-available'), /data-working-orb|step-shimmer/)
})

test('the same step taken several times in a row is one line with a count, and failures keep their own', () => {
  const step = (key: string, name: string, state = 'output-available'): ToolGroupItem => ({kind: 'tool', key, name, state})
  const rows = (items: ToolGroupItem[]) => renderToStaticMarkup(<ToolSteps items={items} isStreaming={false} animateNew={false} />)
  const three = rows([step('a', 'get_note'), step('b', 'get_note'), step('c', 'get_note')])
  assert.match(three, /Opened 3 notes/)
  assert.match(three, /aria-expanded="false"/)
  assert.match(rows([step('a', 'get_note'), step('b', 'get_note', 'input-available')]), /Opening 2 notes/)
  assert.match(rows([step('a', 'get_note')]), /Opened a note/)
  assert.doesNotMatch(rows([step('a', 'get_note'), step('b', 'get_note', 'output-error')]), /2 notes/)
  assert.doesNotMatch(rows([step('a', 'computer_exec'), step('b', 'computer_exec')]), /2 /)
})

test('a finished batch folds into one line; a single call, a running batch and an upgrade request stay', () => {
  const step = (key: string, state = 'output-available', toolOutput?: unknown): ToolGroupItem => ({kind: 'tool', key, name: 'read_file', state, toolOutput} as ToolGroupItem)
  const rows = (items: ToolGroupItem[], finished = true) => renderToStaticMarkup(<ToolSteps items={items} isStreaming animateNew={false} finished={finished} />)
  assert.match(rows([step('a'), step('b')]), /2 tools called/)
  assert.doesNotMatch(rows([step('a'), step('b')]), /step-mark/)
  assert.doesNotMatch(rows([step('a'), step('b')], false), /tools called/)
  assert.doesNotMatch(rows([step('a')]), /tools? called/)
  assert.doesNotMatch(rows([step('a'), step('b', 'input-available')]), /tools called/)
})
