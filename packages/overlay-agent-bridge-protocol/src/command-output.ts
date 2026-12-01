import { z } from 'zod/v3'

export * from './command-output-text.js'

/**
 * How much of a command's output the model reads, shared by the cloud harness and the Agent Host. The end is kept as
 * well as the start, because test failures and build errors usually come last. stdout and stderr share one limit, so
 * a full result stays under the size at which the harness replaces it with a short excerpt.
 */
export const COMMAND_OUTPUT_MIN_CHARS = 2_000
export const COMMAND_OUTPUT_MAX_CHARS = 56_000
/** The saved full log stops here. */
export const COMMAND_OUTPUT_LOG_MAX_BYTES = 10 * 1024 * 1024
/** Each saved-log folder keeps at most this many logs, for at most a day. */
export const COMMAND_OUTPUT_LOG_KEEP = 20
export const COMMAND_OUTPUT_LOG_MAX_AGE_MS = 24 * 60 * 60 * 1000

export const commandOutputLimitSchema = z.number().int().min(COMMAND_OUTPUT_MIN_CHARS).max(COMMAND_OUTPUT_MAX_CHARS)

/** Added to each runtime's description of `computer_exec`. */
export const COMMAND_OUTPUT_DESCRIPTION =
  'Long output keeps its start and end, with the gap marked. When some is left out, outputPath (if returned) is the saved log on that computer: '
  + 'search it with rg or read some of its lines. Use maxOutputChars to see less or more.'
