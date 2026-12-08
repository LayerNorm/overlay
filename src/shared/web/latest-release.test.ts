import assert from 'node:assert/strict'
import test from 'node:test'
import { fetchLatestReleaseInfo } from './latest-release'

test('the download page reads this repository and shows a plain version', async () => {
  const original = globalThis.fetch
  let requested = ''
  globalThis.fetch = (async (url: string) => {
    requested = url
    return Response.json({
      tag_name: 'desktop-v0.7.1', name: 'Overlay Desktop v0.7.1', published_at: '2026-11-29T00:00:00Z',
      assets: [
        { name: 'Overlay-0.7.1-arm64-mac.zip', browser_download_url: 'https://example.com/app.zip' },
        { name: 'overlay-0.7.1.dmg', browser_download_url: 'https://example.com/app.dmg', size: 10 },
      ],
    })
  }) as typeof fetch
  try {
    const release = await fetchLatestReleaseInfo()
    assert.equal(requested, 'https://api.github.com/repos/LayerNorm/overlay/releases/latest')
    assert.equal(release.version, 'v0.7.1')
    assert.equal(release.downloadUrl, 'https://example.com/app.dmg')
  } finally {
    globalThis.fetch = original
  }
})
