import assert from 'node:assert/strict'
import test from 'node:test'
import { NextRequest } from 'next/server'
import { GET } from './route'

const location = (query: string) => GET(new NextRequest(`https://overlay.test/auth/native/connected?${query}`)).headers.get('location')

test('a finished sign-in opens the app with its outcome and nothing else', () => {
  assert.equal(location('slack=installed&code=secret&next=https://evil.test'), 'overlay://connected?slack=installed')
  assert.equal(location('githubError=not_installed'), 'overlay://connected?githubError=not_installed')
  assert.equal(location('slackError=https://evil.test'), 'overlay://connected')
})
