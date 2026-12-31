/** Export files are other companies' data: every value is checked before it is used. */
export function record(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : null
}
export function string(value: unknown): string {
  return typeof value === 'string' ? value : ''
}
export function list(value: unknown): unknown[] {
  return Array.isArray(value) ? value : []
}
export function records(value: unknown): Record<string, unknown>[] {
  return list(value).flatMap(item => {
    const entry = record(item)
    return entry ? [entry] : []
  })
}
