/** Shows where a closed card went: its count shrinks into Work in the sidebar. */
export function flyToWork(from: DOMRect, label: string): void {
  if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return
  const target = Array.from(document.querySelectorAll<HTMLElement>('[data-tour="nav-work"]')).find((node) => node.offsetWidth > 0)
  if (!target || typeof target.animate !== 'function') return
  const to = target.getBoundingClientRect()
  const pill = document.createElement('div')
  pill.className = 'needs-you needs-you-fly'
  pill.setAttribute('aria-hidden', 'true')
  pill.textContent = label
  document.body.append(pill)
  const start = { x: from.right - pill.offsetWidth, y: from.bottom - pill.offsetHeight }
  Object.assign(pill.style, { left: `${start.x}px`, top: `${start.y}px` })
  const x = to.left + to.width / 2 - (start.x + pill.offsetWidth / 2)
  const y = to.top + to.height / 2 - (start.y + pill.offsetHeight / 2)
  const flight = pill.animate(
    [{ transform: 'none', opacity: 1 }, { opacity: 1, offset: 0.7 }, { transform: `translate(${x}px, ${y}px) scale(0.2)`, opacity: 0 }],
    { duration: 620, easing: 'cubic-bezier(0.32, 0.72, 0, 1)', fill: 'both' },
  )
  flight.onfinish = flight.oncancel = () => pill.remove()
}
