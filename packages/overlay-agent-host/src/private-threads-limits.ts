/**
 * Every limit on reading, saving and recalling a private thread, with its reason. Each one limits a single operation,
 * never how long a thread can be: whatever doesn't fit is on the next page, in the next part or in the next batch.
 */

/** A page of messages: the same 30 that every AI thread in Overlay opens with. */
export const MESSAGE_PAGE_SIZE = 30
/** A page also stops here, so one page is parsed and sent between processes in a few milliseconds. A larger message
 * comes alone, as a run of pieces that stops here too, and the page can ask for the rest. */
export const MESSAGE_PAGE_BYTES = 1024 * 1024
/** A part of a large message over this size isn't sent whole: text is cut into slices, and anything else is read by itself. */
export const LARGE_PART_BYTES = 128 * 1024
export const TEXT_SLICE_CHARACTERS = 32 * 1024
/** One read of a large part's JSON, at most about 1 MB. */
export const PART_SLICE_CHARACTERS = 256 * 1024
/** A page of the thread list. A row is a few hundred bytes. */
export const THREAD_PAGE_SIZE = 100
/** A page of tool calls, which also stops at `MESSAGE_PAGE_BYTES`. */
export const TOOL_CALL_PAGE_SIZE = 50
/** A page of edited files. A row is a path and two numbers. */
export const EDIT_PAGE_SIZE = 100

/** One message from the person, in characters: about a million tokens, more than models can read at once. Longer text
 * can go in a file in the thread's folder, which the agent reads in parts. */
export const MAX_USER_MESSAGE_CHARACTERS = 4_000_000
/** Answers in one send. They all belong to one model step, which never asks for close to this many actions. */
export const MAX_APPROVAL_ANSWERS = 1_000

/**
 * A long reply is saved as several messages. Each step saves the open one again and the page copies it on every
 * update, so its size, not the run's length, sets the cost of a step. It closes at the first step past this size, so
 * one page usually holds several. Screenshots are counted separately: they are large but are dropped when the turn ends.
 */
export const REPLY_PART_BYTES = 256 * 1024
export const REPLY_PART_IMAGE_BYTES = 4 * 1024 * 1024

/** Text is searched and read back in pieces of this many characters, so a very long message can be read in parts. */
export const RECALL_PIECE_CHARACTERS = 4_000
/** One read or search result, about 3,000 tokens: small beside the smallest supported context window. */
export const RECALL_RESULT_CHARACTERS = 12_000
export const RECALL_PAGE_PIECES = 40
export const RECALL_SEARCH_RESULTS = 10
export const RECALL_EXCERPT_CHARACTERS = 600
/** Messages are added to search in batches of this many or this size (but at least one), so other threads keep running
 * while a long one is indexed for the first time. */
export const INDEX_BATCH_SIZE = 100
export const INDEX_BATCH_BYTES = 1024 * 1024
/** The person's search waits this long for indexing, then returns what it has and says it isn't finished. */
export const SEARCH_WAIT_MS = 400
/** A page of the person's search: one excerpt for each message. */
export const MESSAGE_SEARCH_RESULTS = 20
export const MAX_SEARCH_CHARACTERS = 500
/** A thread's messages are deleted this many at a time (a few milliseconds each), so other threads keep running. */
export const DELETE_BATCH_SIZE = 500
