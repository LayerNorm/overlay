import assert from 'node:assert/strict'
import test from 'node:test'
import { fetchLatestReleaseInfo } from './latest-release'

test('the download page reads this repository and shows a plain version', async () => {
  const original = globalThis.fetch
  let requested = ''
  let withAll = false
  globalThis.fetch = (async (url: string) => {
    requested = url
    return Response.json({
      tag_name: 'desktop-v0.7.1', name: 'Overlay Desktop v0.7.1', published_at: '2026-11-29T00:00:00Z',
      assets: [
        { name: 'Overlay-0.7.1-arm64-mac.zip', browser_download_url: 'https://example.com/app.zip' },
        { name: 'overlay-0.7.1.dmg', browser_download_url: 'https://example.com/app.dmg', size: 10 },
        ...(withAll ? [
          { name: 'Overlay-0.7.1-windows-x64.exe.blockmap', browser_download_url: 'https://example.com/map' },
          { name: 'Overlay-0.7.1-windows-x64.exe', browser_download_url: 'https://example.com/app.exe' },
          { name: 'Overlay-0.7.1-linux-amd64.deb', browser_download_url: 'https://example.com/app.deb' },
        ] : []),
      ],
    })
  }) as typeof fetch
  try {
    const release = await fetchLatestReleaseInfo()
    assert.equal(requested, 'https://api.github.com/repos/LayerNorm/overlay/releases/latest')
    assert.equal(release.version, 'v0.7.1')
    assert.equal(release.downloadUrl, 'https://example.com/app.dmg')
    assert.equal(release.windowsUrl, null, 'a Mac-only release leaves the previews in place')
    withAll = true
    const all = await fetchLatestReleaseInfo()
    assert.deepEqual([all.windowsUrl, all.linuxUrl], ['https://example.com/app.exe', 'https://example.com/app.deb'])
  } finally {
    globalThis.fetch = original
  }
})
