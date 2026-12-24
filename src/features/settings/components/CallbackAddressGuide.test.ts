import assert from 'node:assert/strict'
import test from 'node:test'
import { callbackAddress, callbackProblem } from './CallbackAddressGuide'

const address = 'localhost:54545/callback'

test('the picture shows the address the sign-in link will really send people to', () => {
  assert.equal(callbackAddress(`https://claude.ai/oauth/authorize?state=s&redirect_uri=${encodeURIComponent(`http://${address}`)}`), address)
  assert.equal(callbackAddress('https://claude.ai/oauth/authorize'), null)
  assert.equal(callbackAddress('not a link'), null)
})

test('a wrong or cut-off address is explained before it is sent', () => {
  assert.equal(callbackProblem(` http://${address}?code=a&state=b `, address), null)
  assert.match(callbackProblem('https://claude.ai/oauth/authorize?code=a&state=b', address)!, /localhost:54545/)
  assert.match(callbackProblem(`http://${address}?code=a`, address)!, /missing/)
  assert.match(callbackProblem('abc123', address)!, /whole address/)
  assert.equal(callbackProblem('http://127.0.0.1:1455/callback?code=a&state=b', null), null)
})
