import { type RefObject, useLayoutEffect } from 'react'
import { canAnimate } from './reduced-motion'

/** How firmly the height follows its content: it covers a new line in about a third of a second. */
const STIFFNESS = 15
const STEP_S = 0.008

/** Moves `height` toward `target` on a critically damped spring, which never overshoots. */
export function glide(state: { height: number; speed: number }, target: number, seconds: number): { height: number; speed: number } {
  let { height, speed } = state
  const steps = Math.max(1, Math.ceil(seconds / STEP_S))
  const dt = seconds / steps
  for (let i = 0; i < steps; i++) {
    speed += (STIFFNESS * STIFFNESS * (target - height) - 2 * STIFFNESS * speed) * dt
    height += speed * dt
  }
  return Math.abs(target - height) < 0.3 && Math.abs(speed) < 4 ? { height: target, speed: 0 } : { height, speed }
}

/**
 * While `active`, the element follows the height of its only child instead of jumping with it, so a new line of text
 * moves what is below it smoothly. The child is never clipped.
 */
export function useGlideHeight(ref: RefObject<HTMLElement | null>, active: boolean): void {
  useLayoutEffect(() => {
    const outer = ref.current
    const inner = outer?.firstElementChild
    if (!active || !outer || !(inner instanceof HTMLElement) || typeof ResizeObserver === 'undefined' || !canAnimate()) return
    let state = { height: inner.offsetHeight, speed: 0 }
    let width = inner.offsetWidth
    let last = 0
    let frame = 0
    const write = () => { outer.style.height = `${state.height}px` }
    const tick = (now: number) => {
      const target = inner.offsetHeight
      state = glide(state, target, Math.min(0.05, Math.max(0, now - last) / 1000))
      last = now
      write()
      frame = state.height === target ? 0 : requestAnimationFrame(tick)
    }
    write()
    const follow = () => {
      if (inner.offsetWidth !== width) {
        // The window or panel changed size, which is not new text.
        width = inner.offsetWidth
        state = { height: inner.offsetHeight, speed: 0 }
        write()
      } else if (!frame && inner.offsetHeight !== state.height) {
        last = performance.now()
        frame = requestAnimationFrame(tick)
      }
    }
    // The held height would hide a change nobody reported, so new text and new sizes both count.
    const text = new MutationObserver(follow)
    text.observe(inner, { childList: true, characterData: true, subtree: true })
    const size = new ResizeObserver(follow)
    size.observe(inner)
    return () => {
      text.disconnect()
      size.disconnect()
      cancelAnimationFrame(frame)
      outer.style.height = ''
    }
  }, [ref, active])
}
