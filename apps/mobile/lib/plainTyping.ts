const PLAIN: Record<string, string> = { '“': '"', '”': '"', '‘': "'", '’': "'", '—': '--', '–': '--' }
/** Longer than a burst of typing, so it was pasted and stays as it is. */
const PASTED = 24

/**
 * The keyboard turns typed quotes and dashes into curly ones, which break code. Puts back what was typed. Fast typing
 * brings several keys at once, with curly ones that were already put back, so those are matched to what is there.
 */
export function plainTyping(before: string, after: string): string {
  let from = 0
  let start = 0
  while (start < after.length) {
    const plain = PLAIN[after[start]!]
    if (after[start] === before[from]) from += 1
    else if (plain && before.startsWith(plain, from)) from += plain.length
    else break
    start += 1
  }
  let to = before.length
  let end = after.length
  while (end > start && to > from) {
    const plain = PLAIN[after[end - 1]!]
    if (after[end - 1] === before[to - 1]) to -= 1
    else if (plain && to - plain.length >= from && before.endsWith(plain, to)) to -= plain.length
    else break
    end -= 1
  }
  const typed = after.slice(start, end)
  const kept = typed.length > PASTED ? typed : typed.replace(/[“”‘’—–]/g, (curly) => PLAIN[curly]!)
  return before.slice(0, from) + kept + before.slice(to)
}
