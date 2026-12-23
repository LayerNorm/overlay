/* eslint-disable @typescript-eslint/no-require-imports */
const assert = require('node:assert/strict')
const test = require('node:test')
const { accessTokenExpiresAt, isAccessTokenFresh, noteNewAccessToken } = require('../lib/accessToken.ts')

const NOW = 1_800_000_000_000
const token = (issued, seconds = 300) => ['h', Buffer.from(JSON.stringify({ iat: issued / 1000, exp: issued / 1000 + seconds, name: 'Zoë ÿ' })).toString('base64url'), 's'].join('.')
const MONTH = NOW + 30 * 86_400_000

test('a token is used until just before its own end, whatever the session says', () => {
  const held = { accessToken: token(NOW), expiresAt: MONTH }
  assert.equal(accessTokenExpiresAt(held), NOW + 300_000)
  assert.equal(isAccessTokenFresh(held, NOW), true)
  assert.equal(isAccessTokenFresh(held, NOW + 239_000), true)
  assert.equal(isAccessTokenFresh(held, NOW + 241_000), false, 'renewed a minute early')
})

test('a token that does not say falls back to the session, and to expired', () => {
  assert.equal(isAccessTokenFresh({ accessToken: 'opaque', expiresAt: MONTH }, NOW), true)
  assert.equal(isAccessTokenFresh({ accessToken: 'opaque' }, NOW), false)
  assert.equal(isAccessTokenFresh({ accessToken: 'a.%%%.c' }, NOW), false)
})

test('a phone with a wrong clock does not renew before every request', () => {
  const phone = NOW + 3_600_000
  const held = { accessToken: token(NOW), expiresAt: MONTH }
  assert.equal(isAccessTokenFresh(held, phone), false)
  noteNewAccessToken(held.accessToken, phone)
  assert.equal(isAccessTokenFresh(held, phone), true)
  assert.equal(isAccessTokenFresh(held, phone + 241_000), false)
  noteNewAccessToken(token(NOW), NOW + 500)
  assert.equal(isAccessTokenFresh(held, NOW), true, 'a right clock clears it')
})
