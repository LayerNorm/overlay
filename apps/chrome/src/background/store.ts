import type { ActiveControl, PendingAsk } from '../messages'
import type { Connection } from './device'
import type { Consent } from '../consent'
import type { SiteAccess } from './sites'

/** Kept until the person changes it. */
export type LocalState = { connection: Connection | null; sites: Record<string, SiteAccess>; consent: Consent | null }

/** Kept while Chrome is open, so it survives Chrome stopping and restarting the service worker. */
export type SessionState = {
  /** Agent tabs and the conversation each belongs to. An agent can only ever use these. */
  tabs: Record<string, string>
  /** Each conversation's current tab. */
  current: Record<string, number>
  groups: Record<string, number>
  windowId: number | null
  /** Runs the person stopped. */
  stopped: string[]
  /** "Allow once" sites, per run. */
  once: Record<string, string[]>
  ask: PendingAsk | null
  active: ActiveControl | null
}

const LOCAL: LocalState = { connection: null, sites: {}, consent: null }
const SESSION: SessionState = { tabs: {}, current: {}, groups: {}, windowId: null, stopped: [], once: {}, ask: null, active: null }

export const readLocal = async () => await chrome.storage.local.get(LOCAL) as LocalState
export const readSession = async () => await chrome.storage.session.get(SESSION) as SessionState
export const writeLocal = (value: Partial<LocalState>) => chrome.storage.local.set(value)

// Updates run one at a time, so two of them never overwrite each other's change.
let queue: Promise<unknown> = Promise.resolve()
function locked<T>(work: () => Promise<T>): Promise<T> {
  const next = queue.then(work, work)
  queue = next.catch(() => undefined)
  return next
}
export const updateSession = (change: (state: SessionState) => Partial<SessionState>) =>
  locked(async () => { await chrome.storage.session.set(change(await readSession())) })
export const updateSites = (change: (sites: Record<string, SiteAccess>) => Record<string, SiteAccess>) =>
  locked(async () => { await writeLocal({ sites: change((await readLocal()).sites) }) })

// The key object itself is stored, which only IndexedDB can do without exporting it.
function keyStore<T>(mode: IDBTransactionMode, run: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    const open = indexedDB.open('overlay-device', 1)
    open.onupgradeneeded = () => { open.result.createObjectStore('keys') }
    open.onerror = () => reject(open.error)
    open.onsuccess = () => {
      const request = run(open.result.transaction('keys', mode).objectStore('keys'))
      request.onsuccess = () => { open.result.close(); resolve(request.result) }
      request.onerror = () => { open.result.close(); reject(request.error) }
    }
  })
}
export const readKey = () => keyStore<CryptoKey | undefined>('readonly', (store) => store.get('device'))
export const writeKey = (key: CryptoKey) => keyStore('readwrite', (store) => store.put(key, 'device'))
export const deleteKey = () => keyStore('readwrite', (store) => store.delete('device'))
