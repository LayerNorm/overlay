/** Connector names and logos, looked up from the catalog as they are needed and shared by every surface. */

import { connectKey } from '@overlay/chat-core/connect-cards'

type CatalogItem = { slug: string; name?: string; logoUrl?: string | null }

const logos = new Map<string, string | null>()
const slugs = new Map<string, string>([['x', 'twitter'], ['xtwitter', 'twitter']])
const lookups = new Map<string, Promise<void>>()
const listeners = new Set<() => void>()
let version = 0

export function subscribeIntegrationLogos(listener: () => void): () => void {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}

/** Changes whenever a name or logo is learned, so a card drawn before that draws again. */
export const integrationLogosVersion = () => version

function changed() {
  version += 1
  for (const listener of listeners) listener()
}

export function getIntegrationLogoUrl(slug: string): string | null {
  return logos.get(slug) ?? null
}

export function setIntegrationLogoUrl(slug: string, url: string | null): void {
  if (logos.get(slug) === url) return
  logos.set(slug, url)
  changed()
}

/** The connector an app's written name stands for, once `lookUpIntegration` has found it. */
export function resolveSlugFromName(name: string): string | null {
  return slugs.get(connectKey(name)) ?? null
}

/** The catalog entry a written name means: the same name or slug, or the one with its maker's name left out ("Search Console"). */
export function matchIntegration<T extends CatalogItem>(items: readonly T[], name: string): T | null {
  const key = connectKey(name)
  const names = (item: T) => [item.slug, item.name ?? ''].map(connectKey)
  return items.find((item) => names(item).includes(key))
    ?? items.find((item) => names(item).some((value) => value === `google${key}` || value === `microsoft${key}`))
    ?? null
}

/** Finds an app's connector and logo once; later calls for the same app do nothing. */
export function lookUpIntegration(name: string, slug?: string): Promise<void> {
  const key = connectKey(slug || resolveSlugFromName(name) || name)
  const known = slug || resolveSlugFromName(name)
  if (!key || (known && logos.has(known))) return Promise.resolve()
  const running = lookups.get(key)
  if (running) return running
  const lookup = (async () => {
    try {
      const res = await fetch(`/api/v1/integrations?${new URLSearchParams({ action: 'search', q: known ?? name, limit: '24' })}`)
      if (!res.ok) throw new Error('Connector lookup failed')
      const data = (await res.json()) as { items?: CatalogItem[] }
      const found = matchIntegration(Array.isArray(data.items) ? data.items : [], known ?? name)
      if (!found) return
      slugs.set(connectKey(name), found.slug)
      logos.set(found.slug, found.logoUrl ?? null)
      if (known) logos.set(known, found.logoUrl ?? null)
      changed()
    } catch {
      // Not remembered, so the next card tries again; until then it shows the app's initial.
      lookups.delete(key)
    }
  })()
  lookups.set(key, lookup)
  return lookup
}
