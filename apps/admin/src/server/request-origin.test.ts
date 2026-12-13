import assert from 'node:assert/strict'
import test from 'node:test'
import { NextRequest } from 'next/server'
import { isStrictSameOriginRequest } from './request-origin'

function request(headers: HeadersInit = {}): NextRequest {
  return new NextRequest('https://admin.example.invalid/api', { headers })
}

test('accepts same-origin requests with same-origin fetch metadata', () => {
  assert.equal(
    isStrictSameOriginRequest(request({
      origin: 'https://admin.example.invalid',
      'sec-fetch-site': 'same-origin',
    })),
    true,
  )
})

test('accepts same-origin requests without fetch metadata', () => {
  assert.equal(isStrictSameOriginRequest(request({ origin: 'https://admin.example.invalid' })), true)
})

test('compares fetch metadata case-insensitively', () => {
  assert.equal(
    isStrictSameOriginRequest(request({
      origin: 'https://admin.example.invalid',
      'sec-fetch-site': 'Same-Origin',
    })),
    true,
  )
})

test('rejects a foreign origin', () => {
  assert.equal(isStrictSameOriginRequest(request({ origin: 'https://attacker.example.invalid' })), false)
})

test('rejects a missing origin', () => {
  assert.equal(isStrictSameOriginRequest(request()), false)
})

test('rejects a null origin', () => {
  assert.equal(isStrictSameOriginRequest(request({ origin: 'null' })), false)
})

test('rejects cross-site and same-site fetch metadata', () => {
  for (const secFetchSite of ['cross-site', 'same-site']) {
    assert.equal(
      isStrictSameOriginRequest(request({
        origin: 'https://admin.example.invalid',
        'sec-fetch-site': secFetchSite,
      })),
      false,
      secFetchSite,
    )
  }
})
