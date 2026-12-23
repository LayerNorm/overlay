/** Pinned rows first, then the most recent; rows with no time keep the order they came in. */
export function orderRows<T extends { id: string; at: number }>(rows: readonly T[], pinned: ReadonlySet<string>): T[] {
  return [...rows].sort((a, b) => Number(pinned.has(b.id)) - Number(pinned.has(a.id)) || b.at - a.at)
}

/** The gray line of a list row: who wrote it when that isn't obvious, then what they said. */
export function previewLine(preview: { text: string; mine: boolean; authorName?: string; others?: readonly unknown[] }, channel: boolean): string {
  if (!preview.text) return ''
  if (preview.mine) return `You: ${preview.text}`
  const many = channel || (preview.others?.length ?? 0) > 1
  return many && preview.authorName ? `${preview.authorName.split(' ')[0]}: ${preview.text}` : preview.text
}
