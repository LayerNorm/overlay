/**
 * A readable model name for an agent's saved model id.
 *
 * Agents from the removed third-party agent feature keep a `byo/<adapter>#<model>` id but now run on Overlay's
 * default model, so they read as Auto. An id the model list doesn't know (a retired model) gets a tidied name
 * instead of the raw id.
 */
export function agentModelName(modelId: string | null | undefined, models: ReadonlyArray<{ id: string; name: string }>): string {
  const id = modelId?.trim()
  if (!id || id.startsWith('byo/')) return 'Auto'
  const known = models.find((model) => model.id === id)
  if (known) return known.name
  const slug = id.split('/').pop()!.replace(/\[.*\]$/, '').replace(/-\d{4}$/, '')
  return slug
    // "opus-5-5" is version 5.5.
    .replace(/(^|-)(\d{1,2})-(\d{1,2})(?=-|$)/, '$1$2.$3')
    .split('-')
    .filter(Boolean)
    .map((word) => (/^\d/.test(word) ? word : word[0]!.toUpperCase() + word.slice(1)))
    .join(' ')
}
