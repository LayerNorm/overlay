import { LARGE_PART_BYTES, MESSAGE_PAGE_BYTES, PART_SLICE_CHARACTERS, TEXT_SLICE_CHARACTERS } from './private-threads-limits.js'
import { textPieces, toolPart } from './private-threads-messages.js'
import type { PrivateMessagePiece, PrivateMessagePieces, PrivatePartSlice, PrivateShortened, PrivateUIMessage } from './private-threads-protocol.js'

/**
 * Splits a message too large for a page so the page can read it in runs of pieces. It's only for showing: nothing here
 * is saved or sent to a model, and the page can't send a message back. Small parts are whole, long text is cut into
 * slices, and any other large part, such as a tool call's result, is a placeholder that is read by itself. The same
 * message always splits the same way, so places in it stay valid until it changes.
 */
type Piece = PrivateMessagePiece & { at: string }

function split(message: PrivateUIMessage): Piece[] {
  return message.parts.flatMap((part, index): Piece[] => {
    const bytes = Buffer.byteLength(JSON.stringify(part))
    if (bytes <= LARGE_PART_BYTES) return [{ at: `${index}:0`, part: index, bytes, value: part }]
    if (part.type === 'text' || part.type === 'reasoning') {
      // Model data kept with the text isn't shown.
      const { type, state } = part
      return textPieces(part.text, TEXT_SLICE_CHARACTERS).map((text, slice) => ({
        at: `${index}:${slice}`, part: index, slice, bytes: Buffer.byteLength(text), value: { type, text, ...(state ? { state } : {}) },
      }))
    }
    return [{ at: `${index}:0`, part: index, large: true, bytes, value: placeholder(part) }]
  })
}

/** What a row shows of a large part before it's read: the call and, when it's small, its input. */
function placeholder(part: PrivateUIMessage['parts'][number]): PrivateUIMessage['parts'][number] {
  const call = toolPart(part)
  if (!call) return { type: 'text', text: '' }
  const { type, toolName, toolCallId, state, input } = call
  const small = Buffer.byteLength(JSON.stringify(input) ?? '') <= LARGE_PART_BYTES / 16
  return { type, ...(toolName ? { toolName } : {}), toolCallId, state, ...(small ? { input } : {}) } as never
}

/** Pieces from `start` in one direction, at least one, up to a page. In thread order either way. */
function run(pieces: Piece[], start: number, direction: 1 | -1): Piece[] {
  const taken: Piece[] = []
  let bytes = 0
  for (let index = start; index >= 0 && index < pieces.length; index += direction) {
    const piece = pieces[index]!
    bytes += Buffer.byteLength(JSON.stringify(piece.value))
    if (taken.length > 0 && bytes > MESSAGE_PAGE_BYTES) break
    taken.push(piece)
  }
  return direction === 1 ? taken : taken.reverse()
}

function ends(pieces: Piece[], taken: Piece[]): Pick<PrivateMessagePieces, 'older' | 'newer'> {
  const [first, last] = [taken[0], taken.at(-1)]
  return {
    older: first && first !== pieces[0] ? first.at : null,
    newer: last && last !== pieces.at(-1) ? last.at : null,
  }
}

const withoutPlace = ({ at: _at, ...piece }: Piece): PrivateMessagePiece => {
  void _at
  return piece
}

/** A large message as a page first shows it: the start of what the person wrote, or the end of a reply, with its answer. */
export function shortenMessage(message: PrivateUIMessage, revision: number): { message: PrivateUIMessage; shortened: PrivateShortened } {
  const pieces = split(message)
  const taken = message.role === 'user' ? run(pieces, 0, 1) : run(pieces, pieces.length - 1, -1)
  return {
    message: { ...message, parts: taken.map(piece => piece.value) },
    shortened: {
      messageId: message.id, revision,
      bytes: pieces.reduce((sum, piece) => sum + piece.bytes, 0),
      pieces: taken.map(withoutPlace).map(({ value: _value, ...piece }) => { void _value; return piece }),
      ...ends(pieces, taken),
    },
  }
}

export function messagePieces(message: PrivateUIMessage, from: { before: string } | { after: string }): PrivateMessagePieces {
  const pieces = split(message)
  const at = 'before' in from ? from.before : from.after
  const index = pieces.findIndex(piece => piece.at === at)
  if (index < 0) throw new Error('That place is no longer valid. Open the thread again.')
  const taken = 'before' in from ? run(pieces, index - 1, -1) : run(pieces, index + 1, 1)
  return { pieces: taken.map(withoutPlace), ...ends(pieces, taken) }
}

/** Part of a large part's JSON. The page puts the slices together before it reads them. */
export function partSlice(message: PrivateUIMessage, part: number, from: number): PrivatePartSlice {
  const json = message.parts[part] === undefined ? null : JSON.stringify(message.parts[part])
  if (json === null || from >= json.length) throw new Error('That place is no longer valid. Open the thread again.')
  // Never between the halves of one character, which wouldn't survive being sent.
  let end = Math.min(json.length, from + PART_SLICE_CHARACTERS)
  if (end < json.length && /[\uD800-\uDBFF]/.test(json[end - 1]!)) end--
  return { json: json.slice(from, end), next: end < json.length ? end : null }
}
