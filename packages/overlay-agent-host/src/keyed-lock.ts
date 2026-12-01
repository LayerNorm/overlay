/**
 * Runs work for the same key one at a time, in call order. Locks are shared by everything in this process, because
 * synced threads and each private turn have their own LocalToolExecutor on the same files and sessions.
 */
const tails = new Map<string, Promise<unknown>>()

export async function withKeyedLock<T>(key: string, work: () => Promise<T>): Promise<T> {
  const result = (tails.get(key) ?? Promise.resolve()).then(work)
  const tail = result.catch(() => undefined)
  tails.set(key, tail)
  try { return await result } finally { if (tails.get(key) === tail) tails.delete(key) }
}
