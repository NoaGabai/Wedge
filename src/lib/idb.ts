// Five stores: the wrapped keys, the encrypted records, the encrypted copies, the encrypted pictures, and what Google Drive last held (encrypted too).
import type { Sealed, Wrapped } from './crypto'
export interface Vault { id: 'vault'; code: Wrapped; recovery: Wrapped }
export interface Row extends Sealed { id: string }
export interface Snapshot { id: string; at: number; reason: 'daily' | 'before'; clients: number; rows: Row[]; photos?: string[] }

let conn: Promise<IDBDatabase> | undefined
const db = () => conn ??= new Promise((ok, no) => {
  const r = indexedDB.open('wedge', 3)
  r.onupgradeneeded = () => { for (const s of ['meta', 'records', 'snapshots', 'photos', 'sync']) if (!r.result.objectStoreNames.contains(s)) r.result.createObjectStore(s, { keyPath: 'id' }) }
  r.onsuccess = () => { r.result.onclose = () => { conn = undefined }; ok(r.result) }
  r.onerror = () => { conn = undefined; no(r.error) }
})
type Store = 'meta' | 'records' | 'snapshots' | 'photos' | 'sync'
export const all = async <T>(store: Store): Promise<T[]> => {
  const d = await db()
  return new Promise((ok, no) => { const r = d.transaction(store).objectStore(store).getAll(); r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error) })
}
export const keys = async (store: Store): Promise<string[]> => {
  const d = await db()
  return new Promise((ok, no) => { const r = d.transaction(store).objectStore(store).getAllKeys(); r.onsuccess = () => ok(r.result as string[]); r.onerror = () => no(r.error) })
}
export const get = async <T>(store: Store, id: string): Promise<T | undefined> => {
  const d = await db()
  return new Promise((ok, no) => { const r = d.transaction(store).objectStore(store).get(id); r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error) })
}
/** Everything inside `work` is saved together or not at all. */
export const tx = async (stores: Store[], work: (s: (n: Store) => IDBObjectStore) => void): Promise<void> => {
  const d = await db()
  return new Promise((ok, no) => {
    const t = d.transaction(stores, 'readwrite')
    t.oncomplete = () => ok(); t.onerror = () => no(t.error); t.onabort = () => no(t.error ?? new Error('aborted'))
    work(n => t.objectStore(n))
  })
}
export const forgetConnection = () => { void conn?.then(d => d.close()); conn = undefined }
