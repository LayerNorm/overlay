import { usePreventZoomTransitionDismissal } from 'expo-router'

const NOWHERE = { maxX: 0, maxY: 0 }

/**
 * Where a drag may close a page that grew out of its thumbnail: nowhere while `blocked`, or only above `below`.
 * It is a component of its own because the hook renders again whenever the page's options change. In a page that sets
 * its options while it renders, that never ends.
 */
export function ZoomDismissal({ blocked = false, below }: { blocked?: boolean; below?: number }) {
  usePreventZoomTransitionDismissal(blocked ? { unstable_dismissalBoundsRect: NOWHERE } : below === undefined ? undefined : { unstable_dismissalBoundsRect: { maxY: below } })
  return null
}
