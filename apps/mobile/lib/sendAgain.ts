/** Waits before each new try, in milliseconds. */
const WAITS = [700, 2_500]

/** No answer came back, so the server may or may not have got it. */
export function isConnectionLoss(reason: unknown): boolean {
  if (!(reason instanceof Error)) return false
  return reason.name === 'AbortError' || /network request failed|network connection was lost|aborted|timed out/i.test(reason.message)
}

/** The first try did arrive and the server is still working on it: asking again gives its answer. */
function isStillSending(reason: unknown): boolean {
  return reason instanceof Error && (reason as { status?: unknown }).status === 409 && /still processing/i.test(reason.message)
}

/** The server asks for two seconds between checks. */
const STILL_SENDING_WAIT = 2_000
const MAX_STILL_SENDING = 15

/**
 * Sends a message, and again if the connection drops before the answer. Only for sends that carry a nonce: the server
 * saves a message with the same nonce once and starts one reply to it, however often it arrives.
 */
export async function sendAgain<T>(send: () => Promise<T>, wait = (ms: number) => new Promise<void>((resolve) => { setTimeout(resolve, ms) })): Promise<T> {
  let losses = 0
  let checks = 0
  for (;;) {
    try {
      return await send()
    } catch (reason) {
      // Only after a lost try can the message being worked on be this one.
      if (losses > 0 && checks < MAX_STILL_SENDING && isStillSending(reason)) {
        checks += 1
        await wait(STILL_SENDING_WAIT)
      } else if (losses < WAITS.length && isConnectionLoss(reason)) {
        await wait(WAITS[losses]!)
        losses += 1
      } else throw reason
    }
  }
}
