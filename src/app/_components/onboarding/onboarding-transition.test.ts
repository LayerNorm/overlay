import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'

const conversation = readFileSync(new URL('./OnboardingConversation.tsx', import.meta.url), 'utf8')
const shell = readFileSync(new URL('./OnboardingShell.tsx', import.meta.url), 'utf8')
const story = readFileSync(new URL('./story/OnboardingStory.tsx', import.meta.url), 'utf8')
const agents = readFileSync(new URL('../../../features/agents/components/AgentConversationWorkspace.tsx', import.meta.url), 'utf8')

test('payment controls keep their identity while saving the task and while busy', () => {
  assert.match(conversation, /busy && session\.step !== 'task'/)
  assert.match(conversation, /<div key=\{session\.step\}/)
  assert.doesNotMatch(conversation, /key=\{`\$\{session\.step\}:\$\{session\.revision\}`\}/)
})

test('completion opens the Overlay chat on the Agents page and retains the last composer until it arrives', () => {
  assert.doesNotMatch(shell, /OnboardingTour|setTimeout/)
  assert.match(shell, /agentThreadHref\(buildWorkspaceHref\(workspaceId, "\/app\/agents", thread\.scope\), thread\.agentId, thread\.conversationId, thread\.scope\)/)
  assert.match(shell, /if \(next\.completed && next\.session\) \{[\s\S]*?setHandoff\(\{ view: result\?\.session \?\? next\.session, finished: next\.session \}\);[\s\S]*?setActive\(false\);[\s\S]*?openChat\(next\.session\)/)
  assert.match(shell, /setResult\(next\)/)
  assert.doesNotMatch(shell, /atWork|endsWith\("\/work"\)/)
  assert.match(shell, /onReady: finishHandoff/)
  assert.match(conversation, /action\.action === 'finish' \? 0 : 450/)
  assert.match(shell, /handoff \? "relative z-10 bg-background"/)
  assert.match(agents, /useOnboardingHandoffReady\(requestedThreadId, detailState === 'unavailable' \|\| \(detailState === 'ready' && !threadScope\.pending\)\)/)
})

test('the story ends on Work, where the first task is, without waiting for the Overlay chat', () => {
  assert.match(shell, /next\.completed && next\.session\?\.flowVersion === 5\) \{[\s\S]*?leave\(buildWorkspaceHref\(workspaceId, "\/app\/work"\)\);[\s\S]*?return;/)
  assert.match(shell, /visibleSession\.flowVersion === 5 \? <OnboardingStory/)
  // The finish is reported only after the story has faded out.
  assert.match(story, /setGone\(true\)\s*await sleep\(420\)\s*onChange\(finished\)/)
})
