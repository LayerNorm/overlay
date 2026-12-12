import assert from 'node:assert/strict'
import test from 'node:test'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'

import { AgentSidebarDetails } from './AgentSidebarDetails'
import { AgentSidebarAdvancedSettings } from './AgentSidebarDetails.parts'
import type { useAgentEditorController } from './AgentEditorPage'

type Controller = ReturnType<typeof useAgentEditorController>

function renderDetails() {
  const editor = {
    loading: false,
    isDefaultMaster: false,

    computersAvailable: false,
    computer: { initialLoading: false },
    form: {
      instructions: 'Answer clearly and ask questions when details are missing.',
      enabledToolGroups: new Set(['memory', 'files']),
      modelId: 'openrouter/free',
      permissionMode: 'ask',
    },
    modelField: {
      modelPickerLabel: 'Auto',
      selectableTextModels: [],
      isFreeTier: false,
      isFreeTierWorkspace: false,
      favoriteScope: 'agent',
      textModelsLoading: false,
    },
  } as unknown as Controller

  return renderToStaticMarkup(
    <AgentSidebarDetails
      editor={editor}
      saveFailed={false}
      onRetry={() => {}}
      onBlurSave={() => {}}
    />,
  )
}

test('agent details render a Model row with one inline picker, plus collapsed Instructions, Tools, and Advanced sections', () => {
  const html = renderDetails()
  // Instructions, Tools, Advanced are disclosures; Model is a plain row whose only control is the picker trigger.
  assert.equal((html.match(/data-state="closed"[^>]*aria-expanded="false"|aria-expanded="false"/g) ?? []).length >= 3, true)
  assert.match(html, /data-slot="agent-model-row"/)
  assert.match(html, />Model</)
  const modelRow = html.slice(html.indexOf('data-slot="agent-model-row"'))
  assert.match(modelRow.slice(0, 2000), /aria-haspopup="dialog"/)
  assert.doesNotMatch(html, /Choose agent model[\s\S]*Choose agent model/)
  assert.match(html, />Instructions</)
  assert.match(html, />Tools</)
  assert.match(html, />Advanced</)
  assert.match(html, /Auto/)
  assert.match(html, /Answer clearly and ask questions when details are missing\./)
  assert.match(html, /2 on/)
  assert.doesNotMatch(html, /More settings/)
  assert.doesNotMatch(html, /Mention-first is enforced/)
})


test('the sidebar identifies its current Computer operator instead of reporting someone else', () => {
  const editor = {
    computersAvailable: true, isDefaultMaster: true,
    form: { name: 'QA agent', permissionMode: 'ask', visibility: 'workspace', enabledToolGroups: new Set(['computer']) },
    computer: { currentUserId: 'qa-operator', computerSize: 'small', computerOpenBusy: false, computerLifecycleBusy: null,
      agentComputer: { id: 'owned-computer', status: 'ready', size: 'small', controlledByUserId: 'qa-operator' } },
  } as unknown as Controller
  const html = renderToStaticMarkup(<AgentSidebarAdvancedSettings editor={editor} />)
  assert.match(html, /You have control\. QA agent is paused\./)
  assert.doesNotMatch(html, /Someone else has control/)
})
