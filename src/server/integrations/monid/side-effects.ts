import type { MonidEndpointCard } from './client'

/**
 * Which of Monid's "not read-only" endpoints really change something (internal/develop/monid.md).
 *
 * Monid also marks an endpoint that way when all it stores is its own answer: generated speech, music, images and
 * video, screenshots and converted files are kept there for a few days so they can be downloaded. Nothing in Overlay's
 * shared account changes and no other customer can reach that file, so Overlay runs those like any read-only endpoint.
 */

/** Categories whose endpoints make a file and return it. */
const GENERATION_CATEGORIES: ReadonlySet<string> = new Set([
  'speech', 'audio', 'music-generation', 'image-generation', 'video-generation',
])

/** Path words of endpoints that manage something kept in the shared account (a cloned voice, an upload), whatever their category. */
const MANAGES_RESOURCES = /(?:^|[/_-])(?:voices|clone|create|update|delete|remove|release|provision|upload|send|publish|share|train|library|profiles?|sessions?)(?:[/_-]|$)/i

/** Lookups and conversions outside those categories that also only return an answer. */
const ANSWER_ONLY_ENDPOINTS: ReadonlySet<string> = new Set([
  'context.dev/parse',
  'leewou/creators/report-pdf',
  'litescrape/web/screenshot',
  'mrscraper/scrape/screenshot',
  'outbound.dev/people/enrich/batch',
  'outbound.dev/people/enrich/email',
  'outbound.dev/people/enrich/phone',
])

/** True when a "not read-only" endpoint only returns its answer. Anything unrecognised stays blocked. */
export function onlyReturnsItsAnswer(card: Pick<MonidEndpointCard, 'provider' | 'endpoint' | 'categories'>): boolean {
  if (ANSWER_ONLY_ENDPOINTS.has(`${card.provider}${card.endpoint}`)) return true
  return Boolean(card.categories?.some(category => GENERATION_CATEGORIES.has(category))) && !MANAGES_RESOURCES.test(card.endpoint)
}
