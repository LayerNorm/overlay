import type { ReplyContext } from '../ChatComposerTypes'

const SNIPPET_CHARACTERS = 160
const QUOTE_CHARACTERS = 16_000

/** The quote the message box shows and the agent reads when the person replies to one message. Null without text. */
export function quoteReply(text: string, from: { replyToTurnId?: string; author?: string; messageId?: string } = {}): ReplyContext {
  const quoted = text.trim()
  if (!quoted) return null
  return {
    snippet: quoted.length > SNIPPET_CHARACTERS ? `${quoted.slice(0, SNIPPET_CHARACTERS)}…` : quoted,
    bodyForModel: quoted.slice(0, QUOTE_CHARACTERS),
    ...from,
  }
}
