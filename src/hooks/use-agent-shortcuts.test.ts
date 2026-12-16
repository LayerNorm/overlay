import assert from 'node:assert/strict'
import test from 'node:test'
import { NEW_AGENT_EVENT } from '@/shared/workspace/sidebar-events'
import { requestNewAgent } from './use-agent-shortcuts'

test('New agent opens in place when handled and otherwise navigates to creation', () => {
  const target = new EventTarget()
  const routes: string[] = []
  const navigate = (href: string) => { routes.push(href) }
  target.addEventListener(NEW_AGENT_EVENT, event => event.preventDefault(), { once: true })
  requestNewAgent(navigate, target)
  assert.deepEqual(routes, [])
  requestNewAgent(navigate, target)
  assert.deepEqual(routes, ['/app/agents?createAgent=1'])
})
