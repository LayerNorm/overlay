import assert from 'node:assert/strict'
import test from 'node:test'
import {
  DEFAULT_AUTH_REDIRECT,
  DESKTOP_AUTH_REDIRECT_URI,
  SESSION_TRANSFER_DEEP_LINK_PREFIX,
} from '@/shared/auth/auth-constants'
import { MOBILE_AUTH_REDIRECT_PATH, normalizeAuthRedirectForBase } from './auth-redirect'

const baseUrl = 'https://overlay.works'

const cases: Array<{
  redirectUri: string | null | undefined
  expected: string | null
  name: string
}> = [
  { name: 'rejects slash-backslash host redirects', redirectUri: '/\\evil.example/cb', expected: null },
  { name: 'rejects backslash host redirects', redirectUri: '\\\\evil.example', expected: null },
  { name: 'rejects tab characters', redirectUri: '/\t/evil.example', expected: null },
  { name: 'rejects newline characters', redirectUri: '/\n/evil.example', expected: null },
  { name: 'rejects scheme-relative redirects', redirectUri: '//evil.example/cb', expected: null },
  { name: 'rejects other origins', redirectUri: 'https://evil.example/cb', expected: null },
  { name: 'rejects javascript URLs', redirectUri: 'javascript:alert(1)', expected: null },
  { name: 'rejects bare app redirects', redirectUri: 'app', expected: null },
  {
    name: 'rejects same-origin paths starting with two slashes',
    redirectUri: 'https://overlay.works//evil.example',
    expected: null,
  },
  { name: 'rejects a scheme mismatch', redirectUri: 'http://overlay.works/app', expected: null },
  { name: 'keeps application paths', redirectUri: '/app', expected: '/app' },
  { name: 'keeps query and fragment values', redirectUri: '/app?x=1#h', expected: '/app?x=1#h' },
  { name: 'trims application paths', redirectUri: '  /app  ', expected: '/app' },
  { name: 'normalizes dot segments', redirectUri: '/a/../b', expected: '/b' },
  {
    name: 'normalizes absolute same-origin URLs',
    redirectUri: 'https://overlay.works/app?x=1#h',
    expected: '/app?x=1#h',
  },
  { name: 'normalizes the base URL to its root path', redirectUri: 'https://overlay.works', expected: '/' },
  { name: 'defaults null redirects', redirectUri: null, expected: DEFAULT_AUTH_REDIRECT },
  { name: 'defaults undefined redirects', redirectUri: undefined, expected: DEFAULT_AUTH_REDIRECT },
  { name: 'defaults empty redirects', redirectUri: '', expected: DEFAULT_AUTH_REDIRECT },
  {
    name: 'maps the desktop deep link to the mobile completion path',
    redirectUri: DESKTOP_AUTH_REDIRECT_URI,
    expected: MOBILE_AUTH_REDIRECT_PATH,
  },
  {
    name: 'maps session transfer deep links to the mobile completion path',
    redirectUri: `${SESSION_TRANSFER_DEEP_LINK_PREFIX}?x=1`,
    expected: MOBILE_AUTH_REDIRECT_PATH,
  },
]

for (const { name, redirectUri, expected } of cases) {
  test(name, () => {
    assert.equal(normalizeAuthRedirectForBase(redirectUri, baseUrl), expected)
  })
}
