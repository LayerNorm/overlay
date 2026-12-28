import assert from 'node:assert/strict'
import test from 'node:test'
import { getIntegrationLogoUrl, lookUpIntegration, matchIntegration, resolveSlugFromName } from './integration-logo-cache'

test('an app is matched by its name, its slug or its name without the maker', () => {
  const items = [{ slug: 'posthog', name: 'PostHog' }, { slug: 'google_search_console', name: 'Google Search Console' }, { slug: 'googlesheets', name: 'Google Sheets' }]
  assert.equal(matchIntegration(items, 'Posthog')?.slug, 'posthog')
  assert.equal(matchIntegration(items, 'Search Console')?.slug, 'google_search_console')
  assert.equal(matchIntegration(items, 'google sheets')?.slug, 'googlesheets')
  assert.equal(matchIntegration(items, 'Hog'), null)
})

test('a lookup runs once per app and tries again after a failure', async () => {
  const original = globalThis.fetch
  let calls = 0
  globalThis.fetch = (async () => {
    calls += 1
    if (calls === 1) return new Response('', { status: 500 })
    return Response.json({ items: [{ slug: 'posthog', name: 'PostHog', logoUrl: 'https://logos.example/posthog' }] })
  }) as typeof fetch
  try {
    await lookUpIntegration('PostHog')
    assert.equal(resolveSlugFromName('PostHog'), null)
    await Promise.all([lookUpIntegration('PostHog'), lookUpIntegration('posthog')])
    await lookUpIntegration('PostHog')
    assert.equal(calls, 2)
    assert.equal(getIntegrationLogoUrl(resolveSlugFromName('PostHog')!), 'https://logos.example/posthog')
  } finally {
    globalThis.fetch = original
  }
})
