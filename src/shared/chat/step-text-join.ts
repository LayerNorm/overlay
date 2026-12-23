/**
 * Joining the public text of consecutive model calls.
 *
 * Separate model calls normally read as separate paragraphs, so their text is
 * joined with a blank line. A call that stopped because it reached its output-token
 * cap is different: the harness continues the same response in the next call, which
 * can start mid-line ("...\n23" then ". The Tagus..."). A blank line there splits the
 * sentence and breaks Markdown lists, so continued text is joined as written.
 */

export const STEP_TEXT_SEPARATOR = '\n\n'

type Part = Record<string, unknown>

/** A saved model step. `outputLimitReached` marks a call cut off by its output-token cap. */
export type JoinableStepTranscript = {
  content: string
  parts: readonly Part[]
  outputLimitReached?: boolean
}

export function joinStepText(previous: string, next: string, continuesPrevious: boolean): string {
  if (!previous) return next
  if (!next) return previous
  return `${previous}${continuesPrevious ? '' : STEP_TEXT_SEPARATOR}${next}`
}

function isTextPart(part: Part | undefined): part is Part & { text: string } {
  return part?.type === 'text' && typeof part.text === 'string'
}

/**
 * Appends one step's parts. When the step continues cut-off text, its first text
 * part extends the previous text part, so the UI renders one Markdown block.
 */
export function appendStepParts(parts: readonly Part[], next: readonly Part[], continuesPrevious: boolean): Part[] {
  const last = parts.at(-1)
  const first = next[0]
  if (!continuesPrevious || !isTextPart(last) || !isTextPart(first)) return [...parts, ...next]
  return [...parts.slice(0, -1), { ...last, text: `${last.text}${first.text}` }, ...next.slice(1)]
}

/**
 * An agent that used several tools checks its work before it finishes. When that check rewrites the answer, the new text
 * replaces the old one. The mark is a prefix on the part's id, so every version of the backend can store it.
 */
const CORRECTED_ANSWER_PREFIX = 'corrected-answer:'

function isCorrectedAnswer(part: unknown): part is Part & { text: string; id: string } {
  const { type, id } = (part ?? {}) as { type?: unknown; id?: unknown }
  return type === 'text' && typeof id === 'string' && id.startsWith(CORRECTED_ANSWER_PREFIX)
}

/** Marks a step's text as the answer that replaces the one before it. */
export function markCorrectedAnswer<T extends { parts: Part[] }>(step: T, id: string): T {
  const first = step.parts.findIndex(isTextPart)
  if (first < 0) return step
  return { ...step, parts: step.parts.map((part, index) =>
    index === first ? { ...part, id: `${CORRECTED_ANSWER_PREFIX}${id}` } : part) }
}

/** Drops each answer that a later part replaced. The mark is used up, so a second pass changes nothing. */
export function withoutReplacedAnswers<T>(parts: readonly T[]): T[] {
  const kept: T[] = []
  for (const part of parts) {
    if (!isCorrectedAnswer(part)) {
      kept.push(part)
      continue
    }
    const replaced = kept.findLastIndex(earlier => (earlier as { type?: unknown } | null)?.type === 'text')
    if (replaced >= 0 && !(kept[replaced] as { storageOmittedParts?: unknown }).storageOmittedParts) kept.splice(replaced, 1)
    kept.push({ ...part, id: part.id.slice(CORRECTED_ANSWER_PREFIX.length) })
  }
  return kept
}

function hasPublicOutput(step: JoinableStepTranscript): boolean {
  return Boolean(step.content) || step.parts.length > 0
}

/** Whether text written after these steps continues the last step's cut-off output. */
export function stepsEndMidOutput(steps: readonly JoinableStepTranscript[]): boolean {
  for (let index = steps.length - 1; index >= 0; index--) {
    const step = steps[index]!
    if (hasPublicOutput(step)) return step.outputLimitReached === true
  }
  return false
}

export function joinStepTranscripts(steps: readonly JoinableStepTranscript[]): {
  content: string
  parts: Part[]
  outputLimitReached: boolean
} {
  // The text written so far, one entry for each separate answer or update.
  const texts: string[] = []
  let parts: Part[] = []
  let continues = false
  for (const step of steps) {
    if (!hasPublicOutput(step)) continue
    const corrects = step.parts.some(isCorrectedAnswer)
    if (corrects) texts.pop()
    if (continues && !corrects && texts.length) texts.push(joinStepText(texts.pop()!, step.content, true))
    else if (step.content) texts.push(step.content)
    parts = corrects ? withoutReplacedAnswers([...parts, ...step.parts]) : appendStepParts(parts, step.parts, continues)
    continues = step.outputLimitReached === true
  }
  return { content: texts.join(STEP_TEXT_SEPARATOR), parts, outputLimitReached: continues }
}

/**
 * Sanitizers trim step text. A cut-off step keeps its trailing whitespace, because
 * the call may have stopped right after a newline that the continuation relies on.
 */
export function keepCutOffTrailingWhitespace(raw: string, sanitized: string): string {
  if (!sanitized) return sanitized
  const trailing = /\s*$/.exec(raw)?.[0] ?? ''
  return trailing && !sanitized.endsWith(trailing) ? `${sanitized.trimEnd()}${trailing}` : sanitized
}
