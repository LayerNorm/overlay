/** Scrolls to a turn. False when it isn't loaded. */
export function scrollToExchangeTurn(turnId: string): boolean {
  const safe =
    typeof CSS !== 'undefined' && typeof CSS.escape === 'function'
      ? CSS.escape(turnId)
      : turnId.replace(/\\/g, '\\\\').replace(/"/g, '\\"')
  const element = document.querySelector(`[data-exchange-turn="${safe}"]`)
  element?.scrollIntoView({ behavior: 'smooth', block: 'start' })
  return element !== null
}
