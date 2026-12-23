import assert from 'node:assert/strict'
import test from 'node:test'
import { acceptsActivity, verifyTeams } from './verify'

const service = 'https://smba.trafficmanager.net/amer/'
const activity = { channelId: 'msteams', serviceUrl: service, conversation: { id: 'thread', tenantId: 'tenant', conversationType: 'personal' } }

test('Teams requires a Microsoft bearer token before dispatch', async () => {
  assert.equal(await verifyTeams(new Request('https://example.org'), JSON.stringify(activity), 'app', 'tenant'), false)
})

test('only Teams personal and channel traffic from the bound tenant and signed service is accepted', () => {
  assert.ok(acceptsActivity(activity, 'tenant', service))
  assert.ok(acceptsActivity({ ...activity, conversation: { ...activity.conversation, conversationType: 'channel' } }, 'tenant', service))
  assert.ok(!acceptsActivity(activity, 'other', service))
  assert.ok(!acceptsActivity({ ...activity, channelData: { tenant: { id: 'other' } } }, 'tenant', service))
  assert.ok(!acceptsActivity(activity, 'tenant', service + 'other'))
  assert.ok(!acceptsActivity({ ...activity, conversation: { ...activity.conversation, conversationType: 'groupChat' } }, 'tenant', service))
  const fake = 'https://smba.trafficmanager.net.example.org/'
  assert.ok(!acceptsActivity({ ...activity, serviceUrl: fake }, 'tenant', fake))
})
