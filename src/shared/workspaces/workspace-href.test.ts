import assert from 'node:assert/strict'
import test from 'node:test'
import { buildWorkspaceHrefForContext } from './workspace-href'

const landing = (workspace: { id: string; slug?: string; routingHandle?: string }, scope: 'personal' | 'workspace') =>
  buildWorkspaceHrefForContext({
    workspaceId: null,
    href: '/app/agents',
    target: null,
    currentScope: scope,
    workspaces: [workspace],
    activeWorkspace: workspace,
  })

test('the server landing builds the same workspace address the app would', () => {
  assert.equal(landing({ id: 'ws-1', slug: 'acme', routingHandle: 'acme' }, 'workspace'), '/w/acme/workspace/agents')
  assert.equal(landing({ id: 'ws-1', slug: 'acme', routingHandle: 'acme' }, 'personal'), '/w/acme/personal/agents')
  // Without a routing handle (a personal workspace) it keeps the ID address and carries the scope.
  assert.equal(landing({ id: 'personal-abc' }, 'personal'), '/app/w/personal-abc/agents?scope=personal')
})
