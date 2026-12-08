import assert from 'node:assert/strict'
import test from 'node:test'
import React from 'react'
import {renderToStaticMarkup} from 'react-dom/server'
import {buildAssistantVisualSequence, type ToolGroupItem, type ToolVisualBlock} from '@overlay/chat-core'
import {ExchangeLoadingState} from '../transcript/ExchangeLoadingState'
import {SingleToolCallRow, ToolCallsCollapsedGroup} from './tool-call-rows'

function markup(items: ToolGroupItem[]) {
  return renderToStaticMarkup(<ToolCallsCollapsedGroup items={items} connectTop={false} connectBottom={false} />)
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

const mcpCall = (state: string, key = 'mcp'): ToolVisualBlock =>
  ({kind: 'tool', key, name: 'call_mcp_tool', state, toolInput: {toolName: 'echo'}})
const row = (block: ToolVisualBlock) => renderToStaticMarkup(<SingleToolCallRow block={block} />)

test('a waiting call says so, without the failed color or the working mark', () => {
  const html = row(mcpCall('approval-requested'))
  assert.match(html, /Calling MCP tool · echo.*· waiting for approval/)
  assert.doesNotMatch(html, /failed|data-status="(error|running)"|data-working-orb/)
})

test('approved, denied and failed calls each look different', () => {
  assert.match(row(mcpCall('input-available')), /data-working-orb/)
  assert.match(row(mcpCall('output-available')), /Called MCP tool · echo/)
  const denied = row(mcpCall('output-denied'))
  assert.match(denied, /Calling MCP tool · echo.*· not run/)
  assert.doesNotMatch(denied, /failed|data-status="error"/)
  const failed = row(mcpCall('output-error'))
  assert.match(failed, /MCP tool failed · echo/)
  assert.match(failed, /data-status="error"/)
  assert.doesNotMatch(failed, /not run|waiting/)
})

test('a denied command keeps its own words', () => {
  const html = row({kind: 'tool', key: 'exec', name: 'computer_exec', state: 'output-denied', toolInput: {command: 'npm test'}})
  assert.match(html, /Running.*npm test.*· not run/)
})

test('a group says what is waiting or was not run, and its label stays neutral', () => {
  const group = (...states: string[]) => markup(states.map((state, index) => mcpCall(state, `call-${index}`)))
  assert.match(group('approval-requested'), /1 tool waiting for approval/)
  assert.match(group('output-available', 'approval-requested'), /2 tools · 1 waiting for approval/)
  assert.match(group('output-denied', 'output-denied'), /2 tools not run/)
  assert.match(group('output-available', 'output-denied'), /2 tools · 1 not run/)
  // A failed call is red on its own row only.
  assert.doesNotMatch(group('approval-requested', 'output-denied'), /data-status="error"/)
  assert.doesNotMatch(group('output-error', 'output-denied'), /data-status="error"/)
})

test('a reply waiting for approval does not say it is thinking', () => {
  const loading = (state: string) => renderToStaticMarkup(
    <ExchangeLoadingState presentation={{active: true, inlineTextMarker: false, marker: 'standalone'}} blocks={[mcpCall(state)]} />)
  assert.equal(loading('approval-requested'), '')
  assert.match(loading('output-available'), /Thinking/)
})
