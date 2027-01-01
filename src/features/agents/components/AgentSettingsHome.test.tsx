import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, test, vi } from 'vitest'
import type { useAgentEditorController } from './AgentEditorPage'

vi.mock('@/contexts/WorkspaceContext', () => ({ useOptionalWorkspace: () => ({ activeWorkspaceId: 'workspace' }) }))
const own = vi.hoisted(() => ({ bridge: null as object | null }))
vi.mock('@/components/desktop/useLocalThreads', () => ({ useLocalThreadsBridge: () => own.bridge }))
vi.mock('@/components/desktop/usePrivateModel', () => ({ useOwnModels: () => ({ runs: () => 'byok/c1/sol', nameOf: () => 'GPT 6.1 Sol' }) }))
vi.mock('@/hooks/use-memories', () => ({ useMemories: () => [{}, {}] }))
vi.mock('@/hooks/use-file-tree', () => ({ useConversationFiles: () => [] }))
vi.mock('./AgentCheckInSetting', () => ({ useAgentCheckIn: () => ({ state: { enabled: true }, summary: '9:00 AM' }) }))
vi.mock('./AgentSettingsHero', () => ({ AgentSettingsHero: () => null }))
vi.mock('../lib/useThreadActivity', () => ({ useThreadActivity: () => ({ plans: [], edits: [{ added: 24, removed: 9 }], totals: null }) }))

import { PRIVATE_THREAD_PANELS, THREAD_PANELS } from './ThreadPanel'
import { AgentSettingsHome } from './AgentSettingsHome'

type Editor = ReturnType<typeof useAgentEditorController>

function rows(agent: Record<string, unknown> = {}, { isDefaultMaster = false, isPrivate = false } = {}) {
  const editor = {
    loading: false, isDefaultMaster, busy: false, computersAvailable: false, computer: { initialLoading: false },
    agent: { id: 'agent', principalId: 'principal', name: 'Atlas', agentRole: 'agent', visibility: 'workspace', canEdit: true, ...agent },
    form: { name: 'Atlas', instructions: 'Answer clearly.\nAsk questions.', enabledToolGroups: new Set(['memory', 'files']), permissionMode: 'ask', visibility: 'workspace' },
    modelField: { modelPickerLabel: 'Auto', selectableTextModels: [] },
  } as unknown as Editor
  const html = renderToStaticMarkup(
    <AgentSettingsHome editor={editor} conversationId={isPrivate ? null : 'conversation'} panels={isPrivate ? PRIVATE_THREAD_PANELS : THREAD_PANELS}
      computerStatus="none" pullRequests={[]} handoffCount="None" onOpen={() => {}} onBlurSave={() => {}} />,
  )
  return html.replace(/<[^>]+>/g, '|').replace(/\|+/g, '|')
}

test('an editor sees every setting with its current value, then this thread', () => {
  const text = rows()
  for (const part of ['Model|Auto', 'Instructions|Answer clearly.', 'Tools|2 on', 'Memories|2', 'Daily check-in|9:00 AM', 'Act without asking',
    'Cloud computer|None', 'Access|Workspace', 'This thread', 'Files|None', 'Changes|', 'Progress|None', 'Assignments|None', 'Archive Atlas']) {
    expect(text).toContain(part)
  }
})

test('in the desktop app on Free, it names the model of theirs that really runs', () => {
  own.bridge = {}
  expect(rows()).toContain('Model|GPT 6.1 Sol')
  own.bridge = null
})

test('someone who cannot edit the agent sees no controls', () => {
  const text = rows({ canEdit: false })
  expect(text).toContain('Model|Auto')
  expect(text).toContain('You don’t have permission to change Atlas.')
  for (const part of ['Instructions', 'Tools', 'Memories', 'Act without asking', 'Archive']) expect(text).not.toContain(part)
})

test('the default agent cannot be archived or moved', () => {
  const text = rows({ agentRole: 'workspace_chief', isDefault: true }, { isDefaultMaster: true })
  expect(text).toContain('Model|Auto')
  expect(text).not.toContain('Archive')
  expect(text).not.toContain('Access')
})

test('a private thread leaves out what a cloud conversation stores', () => {
  const text = rows({}, { isPrivate: true })
  expect(text).toContain('Progress|')
  expect(text).not.toContain('Files')
  expect(text).not.toContain('Assignments')
})
