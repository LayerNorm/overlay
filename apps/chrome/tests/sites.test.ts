import { describe, expect, it } from 'vitest'
import { refusedPage, siteAccess, siteOf } from '../src/background/sites'

describe('siteOf', () => {
  it('is one exact host, and never mixes http with https', () => {
    expect(siteOf('https://www.youtube.com/watch?v=1')).toBe('youtube.com')
    expect(siteOf('https://alice.github.io/')).not.toBe(siteOf('https://bob.github.io/'))
    expect(siteOf('http://example.com/')).not.toBe(siteOf('https://example.com/'))
    expect(siteOf('http://localhost:3000/')).not.toBe(siteOf('http://localhost:4000/'))
    for (const url of ['chrome://settings', 'file:///etc/passwd', 'about:blank', 'not a url', '']) expect(siteOf(url)).toBeNull()
  })
})

describe('refusedPage', () => {
  it("refuses Overlay's own pages, the Web Store and anything that is not a web page", () => {
    for (const url of [
      'https://overlay.works/app', 'https://admin.overlay.works/', 'https://pr-1.preview.overlay.works/app', 'https://overlay.works./app',
      'https://OVERLAY.works/app', 'https://www.getoverlay.io/', 'https://chromewebstore.google.com/detail/x',
      'https://chrome.google.com/webstore/x', 'chrome://extensions', 'chrome-extension://abc/agent-tab.html', 'file:///etc/passwd',
      'javascript:alert(1)', '',
    ]) expect(refusedPage(url, 'https://overlay.works'), url).toBeTruthy()
    // A self-hosted or local app is refused too.
    expect(refusedPage('http://localhost:3000/app', 'http://localhost:3000')).toBeTruthy()
  })

  it('leaves other sites to the person, including look-alike names', () => {
    for (const url of ['https://www.youtube.com/', 'https://notoverlay.works/', 'https://chrome.google.com/']) {
      expect(refusedPage(url, 'https://overlay.works'), url).toBeNull()
    }
  })
})

describe('siteAccess', () => {
  it('asks until the person decides, and a block beats "Allow once"', () => {
    expect(siteAccess('a.example', {}, [])).toBeNull()
    expect(siteAccess('a.example', {}, ['a.example'])).toBe('allow')
    expect(siteAccess('a.example', { 'a.example': 'block' }, ['a.example'])).toBe('block')
    expect(siteAccess('constructor', {}, [])).toBeNull()
  })
})
