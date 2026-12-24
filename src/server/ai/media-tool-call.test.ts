import assert from 'node:assert/strict'
import test from 'node:test'
import { withMediaInstructions } from './media-tool-call'

const call = (names: string[], extra = {}) => withMediaInstructions({
  prompt: [], tools: names.map(name => ({ type: 'function', name, inputSchema: {} })), ...extra,
} as never)
const text = (names: string[]) => String(call(names).prompt[0]?.content)

test('generation goes through every granted Overlay media function, never a native one', () => {
  const content = text(['generate_video', 'edit_video', 'apply_motion_control', 'computer_shell'])
  assert.ok(content.includes('generate_video, edit_video, apply_motion_control.'))
  assert.ok(content.includes('Never use native image_generation or video_generation'))
})

test('editing existing media is never limited to the generation functions', () => {
  const content = text(['generate_video', 'computer_shell'])
  assert.ok(content.includes('This limits AI generation only'))
  assert.match(content, /join, trim.*use any other tool you have, such as FFmpeg/)
  assert.doesNotMatch(content, /use only these/i)
})

test('calls without media functions or with tools off are untouched', () => {
  assert.deepEqual(call(['computer_shell']).prompt, [])
  assert.deepEqual(call(['generate_video'], { toolChoice: { type: 'none' } }).prompt, [])
})
