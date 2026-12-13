import test from 'node:test'
import assert from 'node:assert/strict'
// @ts-expect-error Node's strip-types test runner loads the adjacent TS module directly.
import { redactShareTokens, redactUrlForTelemetry, routeForTelemetry, safeHttpUrl, sameOriginPathUrl } from './safe-url.ts'

test('safeHttpUrl only allows http and https URLs', () => {
  assert.equal(safeHttpUrl('https://example.com/a'), 'https://example.com/a')
  assert.equal(safeHttpUrl('http://example.com/a'), 'http://example.com/a')
  assert.equal(safeHttpUrl('javascript:alert(1)'), null)
  assert.equal(safeHttpUrl('data:text/html,<script></script>'), null)
  assert.equal(safeHttpUrl('/relative/path'), null)
})

test('redactUrlForTelemetry removes sensitive query values and fragments', () => {
  const redacted = redactUrlForTelemetry('https://overlay.works/auth/callback?code=abc&state=def&ok=1#frag')
  assert.equal(redacted, 'https://overlay.works/auth/callback?code=%5Bredacted%5D&state=%5Bredacted%5D&ok=1')
})

test('redactShareTokens removes share tokens from paths and leaves surrounding URL parts intact', () => {
  assert.equal(
    redactShareTokens('https://overlay.works/share/c/sentryprobeZ9y8X7w6V5u4T3s2R1q0PONML?x=1#h'),
    'https://overlay.works/share/c/[redacted]?x=1#h',
  )
  assert.equal(redactShareTokens('/share/f/abc123'), '/share/f/[redacted]')
  assert.equal(redactShareTokens('/api/share/file/abc123/download'), '/api/share/file/[redacted]/download')
  assert.equal(redactShareTokens('/share/c/:token'), '/share/c/:token')
  assert.equal(redactShareTokens('/share/c/[token]'), '/share/c/[token]')
  assert.equal(redactShareTokens('/api/v1/shares/impact'), '/api/v1/shares/impact')
  assert.equal(redactShareTokens('/share/cx/abc123'), '/share/cx/abc123')
  assert.equal(redactShareTokens('/share/c/abc123?next=/share/c/def456#ghi789'), '/share/c/[redacted]?next=/share/c/[redacted]#ghi789')
  assert.equal(
    redactShareTokens('/share/c/abc123?next=%2Fshare%2Fc%2Fdef456'),
    '/share/c/[redacted]?next=%2Fshare%2Fc%2F[redacted]',
  )
  assert.equal(redactShareTokens('/%2fshare%2fc%2fabc123'), '/%2fshare%2fc%2f[redacted]')
  assert.equal(
    redactShareTokens('/%2fshare%2fc%2fabc123%2fnext'),
    '/%2fshare%2fc%2f[redacted]%2fnext',
  )
  for (const delimiter of ['/next', '?next', '#next', ' next', '"next', "'next"]) {
    assert.equal(
      redactShareTokens(`/share/c/abc123${delimiter}`),
      `/share/c/[redacted]${delimiter}`,
    )
  }

  const redacted = redactShareTokens('/share/c/abc123')
  assert.equal(redactShareTokens(redacted), redacted)
})

test('routeForTelemetry redacts identifier-shaped route segments', () => {
  assert.equal(routeForTelemetry('/app/files/file_123'), '/app/files/:id')
  assert.equal(routeForTelemetry('/share/c/verylongprivate_share_token_123'), '/share/c/:id')
  assert.equal(routeForTelemetry('/app/pricing'), '/app/pricing')
  assert.equal(routeForTelemetry('/compare/ai-employee-platforms'), '/compare/ai-employee-platforms')
  assert.equal(routeForTelemetry('/app/agents/k57abc123def456ghi789jkl012mno34'), '/app/agents/:id')
  assert.equal(routeForTelemetry('/app/agents/abcdef12-3456-4789-abcd-ef0123456789'), '/app/agents/:id')
  assert.equal(routeForTelemetry('/app/w/acme/chat'), '/app/w/:workspace/chat')
  assert.equal(routeForTelemetry('/w/acme/personal/agents'), '/w/:workspace/personal/agents')
})

test('sameOriginPathUrl rejects network-path and external URLs', () => {
  assert.equal(
    sameOriginPathUrl('https://overlay.works', '/account?x=1'),
    'https://overlay.works/account?x=1',
  )
  assert.equal(
    sameOriginPathUrl('https://overlay.works', '//evil.example/phish'),
    'https://overlay.works/account',
  )
  assert.equal(
    sameOriginPathUrl('https://overlay.works', 'https://evil.example/phish'),
    'https://overlay.works/account',
  )
  // Browsers read a backslash as a slash, so `/\evil.example` is the network path `//evil.example`.
  assert.equal(
    sameOriginPathUrl('https://overlay.works', '/\\evil.example/phish', '/app/agents'),
    'https://overlay.works/app/agents',
  )
})
