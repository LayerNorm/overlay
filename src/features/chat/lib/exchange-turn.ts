/** Whether a turn is in the open chat's loaded part. */
export function isExchangeTurnLoaded(turnId: string): boolean {
  return document.querySelector(`[data-exchange-turn="${CSS.escape(turnId)}"]`) !== null
}
