/**
 * Hands something from one part of the app to another that may not be on screen yet, such as a sidebar menu asking a
 * thread it is opening to do something. The one it is for takes it once. Kept in memory only, never in the URL.
 */
export function oneShotRequest<T>(isFor: (request: T, id: string) => boolean) {
  let waiting: T | null = null
  const listeners = new Set<() => void>()
  return {
    ask(request: T): void {
      waiting = request
      for (const listener of listeners) listener()
    },
    take(id: string): T | null {
      if (waiting === null || !isFor(waiting, id)) return null
      const request = waiting
      waiting = null
      return request
    },
    listen(listener: () => void): () => void {
      listeners.add(listener)
      return () => { listeners.delete(listener) }
    },
  }
}

/** Shows an agent's settings beside its thread, or its Model page. */
export const agentSettingsRequest = oneShotRequest<{ agentId: string; page?: 'model' }>(({ agentId }, id) => agentId === id)

/** Starts moving a thread on this computer to the cloud, by thread id. */
export const moveToCloudRequest = oneShotRequest<string>((threadId, id) => threadId === id)
