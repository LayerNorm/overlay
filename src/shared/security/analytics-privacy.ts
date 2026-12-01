import { redactPrivateThreadIds, routeForTelemetry, telemetryReferrer, telemetryUrl } from './safe-url'

/**
 * Vercel Web Analytics and Speed Insights. Their scripts call this for every event, on first load and on in-app
 * navigation. It can change the address only: `VercelInsights` supplies the route, and the script adds the referrer by
 * itself, when it comes from another site. So an event whose referrer has a private thread ID is dropped.
 */
export function cleanVercelEvent<T extends { url: string }>(event: T): T | null {
  if (typeof document !== 'undefined' && redactPrivateThreadIds(document.referrer) !== document.referrer
    && !document.referrer.includes(window.location.host)) return null
  const url = telemetryUrl(event.url)
  return url ? { ...event, url } : null
}

function cleanProperty(value: unknown, key = ''): unknown {
  if (typeof value === 'string') {
    if (/referrer$/i.test(key)) return telemetryReferrer(value)
    if (/pathname$/i.test(key)) return routeForTelemetry(value)
    if (/url$/i.test(key)) return telemetryUrl(value) ?? ''
    return redactPrivateThreadIds(value)
  }
  if (Array.isArray(value)) return value.map((entry) => cleanProperty(entry))
  if (value && Object.getPrototypeOf(value) === Object.prototype) {
    return Object.fromEntries(Object.entries(value).map(([name, entry]) => [name, cleanProperty(entry, name)]))
  }
  return value
}

/**
 * PostHog adds the page address, the first address of the visit and the referrer to every event, including the ones it
 * saves on the person (`$set`, `$set_once`). Session replay data is compressed, so it is turned off where it matters
 * instead (`posthog-client.ts`).
 */
export function cleanPostHogEvent<T extends { event: string; properties: object; $set?: object; $set_once?: object }>(
  event: T | null,
): T | null {
  if (!event || event.event === '$snapshot') return event
  return {
    ...event,
    properties: cleanProperty({ ...event.properties }),
    ...(event.$set ? { $set: cleanProperty({ ...event.$set }) } : {}),
    ...(event.$set_once ? { $set_once: cleanProperty({ ...event.$set_once }) } : {}),
  }
}
