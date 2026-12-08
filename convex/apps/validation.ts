/** Limits for an app. The HTML stays well under Convex's 1 MiB document limit. */
export const APP_LIMITS = { name: 200, description: 2_000, html: 500_000 } as const

export function requiredAppField(value: string, field: 'name' | 'html'): string {
  const trimmed = field === 'html' ? value : value.trim()
  if (!trimmed.trim()) throw new Error(`APP_INVALID:${field}_required`)
  if (trimmed.length > APP_LIMITS[field]) throw new Error(`APP_INVALID:${field}_too_long`)
  return trimmed
}
