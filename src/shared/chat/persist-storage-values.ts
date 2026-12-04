import { shortenCommandOutput } from './command-output-value'

/** Caps the tool values and text an assistant reply stores, so every save stage stays within storage limits. */

const MAX_PERSISTED_TOOL_VALUE_CHARS = 4_000

/**
 * A shortened value keeps its short fields (names, paths, ids, links, counts) in their usual places, because the
 * chat's tool rows, file cards and line totals read them. They share the value's own limit with its text.
 */
const MAX_KEPT_DETAILS_CHARS = 2_000
const MAX_KEPT_STRING_CHARS = 500
const MAX_KEPT_ITEMS = 20
const MAX_KEPT_DEPTH = 3
/** Fields this file writes itself, so a value's own field with the same name can't stand in for them. */
const WRAPPER_FIELDS = new Set(['truncated', 'summary', 'sources', 'detailsKept'])

export function truncateForPersistence(text: string, maxChars: number): string {
  if (text.length <= maxChars) return text
  return `${text.slice(0, maxChars).trimEnd()}\n\n[truncated ${text.length - maxChars} chars for storage]`
}

function stringifyForPersistence(value: unknown): string {
  if (typeof value === 'string') return value
  try {
    return JSON.stringify(value)
  } catch {
    return String(value)
  }
}

const STORAGE_TRUNCATION_MARKER = /\n\n\[truncated \d+ chars for storage\]$/
/** Room for the marker itself, so text this file already truncated is recognised as done. */
const MAX_STORAGE_MARKER_CHARS = 48

/** Text this file already cut to `maxChars`: compacting it again must leave it alone. */
function isTruncatedForPersistence(text: string, maxChars: number): boolean {
  return text.length <= maxChars + MAX_STORAGE_MARKER_CHARS && STORAGE_TRUNCATION_MARKER.test(text)
}

/** A tool value this file already shortened to `{ truncated, summary, ...details }` (web sources may ride along). */
function isCompactedToolValue(value: unknown): value is Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false
  const record = value as Record<string, unknown>
  return record.truncated === true
    && typeof record.summary === 'string'
    && isTruncatedForPersistence(record.summary, MAX_PERSISTED_TOOL_VALUE_CHARS)
    && (record.detailsKept === true || Object.keys(record).every(key => WRAPPER_FIELDS.has(key)))
}

/** Saved before details were kept, so what its row shows may be missing and only the full trace still has it. */
export function lostToolDetails(value: unknown): boolean {
  return isCompactedToolValue(value) && value.detailsKept !== true
}

function shortFields(value: unknown, depth: number): unknown {
  if (typeof value === 'string') return value.length <= MAX_KEPT_STRING_CHARS ? value : undefined
  if (value === null || typeof value === 'number' || typeof value === 'boolean') return value
  if (typeof value !== 'object' || depth >= MAX_KEPT_DEPTH) return undefined
  if (Array.isArray(value)) {
    const items = value.slice(0, MAX_KEPT_ITEMS).map(item => shortFields(item, depth + 1)).filter(item => item !== undefined)
    return items.length ? items : undefined
  }
  const fields = Object.entries(value)
    .map(([key, item]) => [key, shortFields(item, depth + 1)] as const)
    .filter(([, item]) => item !== undefined)
  return fields.length ? convexSafeObject(fields) : undefined
}

/** The short fields that fit, smallest first, so one long list can't push out a file name. */
function keptDetails(value: object): Record<string, unknown> {
  if (Array.isArray(value)) return {}
  const fields = Object.entries(value)
    .filter(([key]) => !WRAPPER_FIELDS.has(key))
    .map(([key, item]) => ({ key: convexFieldName(key), item: shortFields(item, 1) }))
    .filter(({ item }) => item !== undefined)
    .map(field => ({ ...field, chars: JSON.stringify(field.key).length + JSON.stringify(field.item).length + 2 }))
    .sort((left, right) => left.chars - right.chars)
  const kept: Record<string, unknown> = {}
  let chars = 0
  for (const field of fields) {
    chars += field.chars
    if (chars > MAX_KEPT_DETAILS_CHARS) break
    if (!Object.hasOwn(kept, field.key)) kept[field.key] = field.item
  }
  return kept
}

/**
 * Caps a tool input or output for storage. Every save stage (live progress, model stream, transcript, delivery,
 * message save) runs this over parts an earlier stage already compacted, so it must be idempotent: re-wrapping a
 * wrapper nested the value deeper on each pass and filled its budget with escape characters.
 */
export function compactToolValueForPersistence(value: unknown): unknown {
  if (value == null) return value
  if (typeof value === 'string') {
    return isTruncatedForPersistence(value, MAX_PERSISTED_TOOL_VALUE_CHARS)
      ? value
      : truncateForPersistence(value, MAX_PERSISTED_TOOL_VALUE_CHARS)
  }
  if (typeof value === 'number' || typeof value === 'boolean') return value
  if (isCompactedToolValue(value)) return value

  const serialized = stringifyForPersistence(value)
  if (serialized.length <= MAX_PERSISTED_TOOL_VALUE_CHARS) {
    return clampNestingDepth(value)
  }
  // A command keeps all its fields and both ends of its output, so it needs no summary.
  const command = shortenCommandOutput(value, MAX_PERSISTED_TOOL_VALUE_CHARS)
  if (command) return clampNestingDepth(command)
  const details = typeof value === 'object' ? keptDetails(value) : {}
  return {
    ...details,
    truncated: true,
    detailsKept: true,
    summary: truncateForPersistence(serialized, MAX_PERSISTED_TOOL_VALUE_CHARS - JSON.stringify(details).length),
  }
}

export function clampNestingDepth(value: unknown, maxDepth = 10, currentDepth = 0): unknown {
  if (currentDepth >= maxDepth) {
    if (value === null || value === undefined) return value
    if (typeof value !== 'object') return value
    return '[truncated: too deeply nested]'
  }
  if (Array.isArray(value)) {
    return value.map((item) => clampNestingDepth(item, maxDepth, currentDepth + 1))
  }
  if (value !== null && typeof value === 'object') {
    return convexSafeObject(Object.keys(value as object).map(key =>
      [key, clampNestingDepth((value as Record<string, unknown>)[key], maxDepth, currentDepth + 1)] as const))
  }
  return value
}

const MAX_CONVEX_FIELD_NAME_CHARS = 1024

/**
 * A field name Convex accepts. Tool values carry whatever keys an outside API sent, and Convex rejects a whole write
 * when one key starts with `$` (JSON Schema's `$schema`, `$ref`, `$defs`), holds a character outside printable
 * ASCII, or runs past 1024 characters. Such keys are escaped (`$schema` becomes `\$schema`, `é` becomes `\u00e9`);
 * the full value is still kept unchanged in the transcript's file storage.
 */
export function convexFieldName(key: string): string {
  let safe = ''
  for (let index = 0; index < key.length; index++) {
    const code = key.charCodeAt(index)
    safe += code >= 32 && code < 127 ? key[index] : `\\u${code.toString(16).padStart(4, '0')}`
  }
  if (safe.startsWith('$')) safe = `\\${safe}`
  return safe.length > MAX_CONVEX_FIELD_NAME_CHARS ? safe.slice(0, MAX_CONVEX_FIELD_NAME_CHARS) : safe
}

/** Builds an object from entries with every key made safe for Convex. A key whose escaped name is taken is dropped. */
function convexSafeObject(entries: ReadonlyArray<readonly [string, unknown]>): Record<string, unknown> {
  const result: Record<string, unknown> = {}
  for (const [key, item] of entries) {
    const name = convexFieldName(key)
    if (!Object.hasOwn(result, name)) result[name] = item
  }
  return result
}
