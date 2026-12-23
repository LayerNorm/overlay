/** Whether motion can and should run here: there are frames to draw, and the person has not asked for less of it. */
export function canAnimate(): boolean {
  if (typeof requestAnimationFrame !== 'function') return false
  return typeof window === 'undefined' || typeof window.matchMedia !== 'function'
    || !window.matchMedia('(prefers-reduced-motion: reduce)').matches
}
