const key = (toolKey: string) => `overlay:created-draft:${toolKey}`

/** What this browser made from a draft: an automation's id. Only a hint, checked against the live list. */
export function rememberedCreated(toolKey: string): string | null {
  if (typeof window === 'undefined') return null
  try {
    return window.localStorage.getItem(key(toolKey))
  } catch {
    return null
  }
}

export function rememberCreated(toolKey: string, id: string): void {
  try {
    window.localStorage.setItem(key(toolKey), id)
  } catch {
    // Blocked storage: the automation is still found by its name and instructions.
  }
}
