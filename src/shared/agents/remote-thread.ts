/**
 * Continuing a thread on its computer from a browser (internal/develop/private-threads.md, "From a browser"). The
 * browser leaves a command; the desktop app's page on that computer picks it up, runs the turn and sends the reply back.
 */
export const REMOTE_COMMAND_WAIT_MS = 30_000
export const REMOTE_MESSAGE_MAX_CHARACTERS = 100_000
export const REMOTE_REPLY_MAX_BYTES = 600_000

const ERRORS: Record<string, string> = {
  COMPUTER_NOT_FOUND: 'This computer was removed. Connect it again in Overlay on it.',
  COMPUTER_OFF: 'This computer is off for agents. Turn it on in Settings → Computers.',
  COMPUTER_OFFLINE: 'Overlay isn’t open on that computer.',
  THREAD_BUSY: 'The agent is still replying. Wait for it to finish, or stop it.',
  THREAD_NOT_FOUND: 'This thread isn’t available any more.',
  AGENT_NOT_FOUND: 'This agent isn’t available any more.',
  REPLY_NOT_SYNCED: 'The reply is saved on the computer but couldn’t be sent here. Open the thread there.',
  MESSAGE_TOO_LONG: 'This message is too long to send from a browser.',
}

/** Why a turn failed, from its computer: one of the codes above, or that computer's own words. */
export function remoteTurnError(error: string): string {
  return ERRORS[error] ?? error
}

export function remoteThreadError(error: unknown): string {
  const text = error instanceof Error ? error.message : String(error)
  return Object.entries(ERRORS).find(([code]) => text.includes(code))?.[1] ?? 'Couldn’t reach that computer. Try again.'
}

/** The newest messages that fit in one update, in order. */
export function fitReplyBodies(bodies: readonly string[], limit = REMOTE_REPLY_MAX_BYTES): string[] {
  const encoder = new TextEncoder()
  const kept: string[] = []
  let size = 0
  for (const body of [...bodies].reverse()) {
    size += encoder.encode(body).byteLength
    if (size > limit) break
    kept.unshift(body)
  }
  return kept
}
