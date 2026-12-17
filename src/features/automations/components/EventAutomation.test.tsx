import React, { act } from 'react'
import { createRequire } from 'node:module'
import { afterEach, expect, test, vi } from 'vitest'
import { EventAutomation } from './EventAutomation'

const fixture = vi.hoisted(() => ({
  push: vi.fn(), changeEvent: vi.fn(async () => ({ success: true })),
  rule: { _id: 'event:rule', name: 'Reply drafts', instructions: 'Be concise', email: 'test@example.org',
    state: 'active', enabled: true, conversationId: 'original', agentId: 'assistant', updatedAt: 10,
    recent: [{ id: 'delivery', state: 'drafted', at: 10000 }] },
}))
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: fixture.push }) }))
vi.mock('@/hooks/use-live-automations', () => ({ useEventRules: () => [fixture.rule] }))
vi.mock('@/hooks/use-agent-directory', () => ({ useAgentDirectory: () => ({ agents: [] }) }))
vi.mock('@/shared/app/overlay-app-client', () => ({ overlayAppClient: { automations: { changeEvent: fixture.changeEvent } } }))
vi.mock('@overlay/modules-react/shell', () => ({ AppScreenShell: 'main', AppScreenBody: 'section', AppScreenHeader: 'header' }))
vi.mock('./AutomationComposerPickers', () => ({ AutomationAvatar: () => null }))
vi.mock('./AutomationDetailsPanel.parts', () => ({ InlineName: () => null }))
vi.mock('@overlay/ui/primitives', () => ({ Button: 'button', Switch: 'switch', Textarea: 'textarea', toast: { error: vi.fn() } }))

type Control = { props: { onClick(): void; onCheckedChange(value: boolean): void; onChange(event: { target: { value: string } }): void }; children: unknown[] }
const { create } = createRequire(import.meta.url)('react-test-renderer') as {
  create(element: React.ReactElement): { root: { findAllByType(type: string): Control[] }; unmount(): void }
}
afterEach(() => vi.unstubAllGlobals())

test('event settings link to the original DM, edit, pause and confirm deletion', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  let view!: ReturnType<typeof create>
  await act(async () => { view = create(<EventAutomation id="event:rule" />) })
  const controls = (type: string) => view.root.findAllByType(type)
  const click = (label: string) => act(async () => {
    controls('button').find(button => button.children.some(child => typeof child === 'string' && child.trim() === label))!.props.onClick()
  })
  expect(controls('span').flatMap(span => span.children)).toContain('Draft saved')
  await click('Open thread')
  expect(fixture.push).toHaveBeenCalledWith(expect.stringContaining('id=original'))
  await click('Edit')
  await act(async () => controls('textarea')[0]!.props.onChange({ target: { value: 'Use my style' } }))
  await click('Save')
  await act(async () => controls('switch')[0]!.props.onCheckedChange(false))
  await click('Delete automation')
  expect(fixture.changeEvent).toHaveBeenCalledTimes(2)
  await click('Delete')
  expect(fixture.changeEvent.mock.calls).toEqual([
    [{ operation: 'edit', id: 'rule', expectedUpdatedAt: 10, instructions: 'Use my style' }],
    [{ operation: 'pause', id: 'rule', expectedUpdatedAt: 10 }],
    [{ operation: 'delete', id: 'rule', expectedUpdatedAt: 10 }],
  ])
  await act(async () => view.unmount())
})
