const key = (userId: string, workspaceId: string) => `overlay:setup-done:${userId}:${workspaceId}`

/** Whether this browser has already seen setup finished here. Only a hint: the server still decides. */
export function setupKnownDone(userId: string | undefined, workspaceId: string): boolean {
  if (typeof window === 'undefined' || !userId) return false
  try {
    return window.localStorage.getItem(key(userId, workspaceId)) === '1'
  } catch {
    return false
  }
}

export function rememberSetupDone(userId: string | undefined, workspaceId: string, done: boolean): void {
  if (!userId) return
  try {
    if (done) window.localStorage.setItem(key(userId, workspaceId), '1')
    else window.localStorage.removeItem(key(userId, workspaceId))
  } catch {
    // Blocked storage only means the boot screen waits for the server.
  }
}
