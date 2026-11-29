import { APP_ORIGIN } from '../config'

/**
 * The site a permission covers: one exact host (without `www.`), not a whole domain, because hosts under one domain
 * can belong to different people (`alice.github.io`, `bob.github.io`). Plain http is its own site, so allowing
 * `https://example.com` never covers a page someone on the network could have changed.
 */
export function siteOf(url: string): string | null {
  let parsed: URL
  try { parsed = new URL(url) } catch { return null }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return null
  const host = parsed.host.replace(/^www\./, '')
  return parsed.protocol === 'http:' ? `http://${host}` : host
}

const under = (host: string, domain: string) => host === domain || host.endsWith(`.${domain}`)

/**
 * Pages no permission can open to an agent. On Overlay's own pages an agent could approve its own requests and change
 * its own permissions; on the Chrome Web Store it could install extensions.
 */
export function refusedPage(url: string, appOrigin = APP_ORIGIN): string | null {
  let parsed: URL
  try { parsed = new URL(url) } catch { return 'This page cannot be used by agents.' }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return 'Agents can only use web pages, not browser or file pages.'
  // A trailing dot names the same host, so it must not get past these checks.
  const host = parsed.hostname.replace(/\.+$/, '')
  if (host === new URL(appOrigin).hostname || under(host, 'overlay.works') || under(host, 'getoverlay.io')) {
    return "Agents cannot use Overlay's own pages in the browser."
  }
  if (host === 'chromewebstore.google.com' || (host === 'chrome.google.com' && parsed.pathname.startsWith('/webstore'))) {
    return 'Agents cannot use the Chrome Web Store.'
  }
  return null
}

export type SiteAccess = 'allow' | 'block'
export type SiteDecision = 'once' | 'always' | 'deny'

/** The person's standing choice for a site, then this run's "Allow once". Null means ask. */
export function siteAccess(site: string, saved: Record<string, SiteAccess>, once: readonly string[]): SiteAccess | null {
  if (Object.hasOwn(saved, site)) return saved[site]!
  return once.includes(site) ? 'allow' : null
}
