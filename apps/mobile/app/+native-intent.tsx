import { incomingRoute } from '../lib/incomingLinks'

export function redirectSystemPath({ path, initial }: { path: string; initial: boolean }): string {
  const route = incomingRoute(path)
  // The entry page decides where a launch starts. In an open app it would only show blank, then replace the next page.
  return route === '/' && !initial ? '/agents' : route
}
