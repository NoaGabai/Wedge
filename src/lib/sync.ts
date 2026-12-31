// Keeps the user's Drive and this device the same, one encrypted file per client and one per picture.
// Drive holds its own key, wrapped with the recovery code, so another device can open the files with that code.
// For every client this device remembers the file as Drive last had it (`Base`). Comparing with it tells which side changed what.
import * as idb from './idb'
import * as drive from './drive'
import { DriveError, type DriveFile } from './drive'
import { b64, cleanRecovery, importKey, open, openBytes, random, seal, sealBytes, unb64, unwrap, wrap, type Bytes } from './crypto'
import { merge, picturesOf, sameFile } from './merge'
import type { Rec } from './types'

/** What the store lets the sync do. Everything about records stays in the store. */
export interface Host {
  key: () => CryptoKey | null
  /** A client's file as it is now, or nothing when there is no such client. */
  file: (clientId: string) => Rec[] | undefined
  clientIds: () => string[]
  pictures: () => { id: string; clientId: string }[]
  /** Waits until everything in memory is also on the device. */
  settled: () => Promise<void>
  replaceFile: (clientId: string, list: Rec[], joined: boolean) => void
  purge: (clientId: string) => Promise<void>
  picture: (id: string) => Promise<Bytes | null>
  keepPicture: (id: string, bytes: Bytes) => Promise<void>
  recovery: () => string
  therapist: () => string
  adoptRecovery: (code: string) => Promise<void>
  changed: () => void
}
let host: Host
export const attach = (h: Host) => { host = h }

export type Phase = 'off' | 'ok' | 'busy' | 'reconnect' | 'offline' | 'problem'
export interface Status { phase: Phase; problem: string; waiting: number; last?: number; email: string; filling: boolean }
interface State { key: string; keyId: string; who: string; email: string; gone: string[]; revive: string[]; last?: number; filled?: boolean; token?: drive.Token }
interface Base { file: string; rev: string; list: Rec[] }
let state: State | undefined, cloud: CryptoKey | undefined
let bases = new Map<string, Base>(), dirty = new Set<string>()
let turn = 0 // goes up when the app locks, so that a sync from before does not go on
let phase: Phase = 'off', problem = '', running: Promise<void> | undefined, again = false, stop = false, held = 0
let timer: ReturnType<typeof setTimeout> | undefined

export const connected = () => !!state
export const waiting = () => state ? dirty.size + state.gone.length : 0
export const status = (): Status => ({ phase, problem, waiting: waiting(), last: state?.last, email: state?.email ?? '', filling: !!state && !state.filled })
const show = (p: Phase, why = '') => { if (phase !== p || problem !== why) { phase = p; problem = why; host.changed() } }

// ---- what this device remembers, encrypted like everything else
const rowOf = async (k: CryptoKey, id: string, v: unknown): Promise<idb.Row> => ({ id, ...(await seal(k, v, 'sync:' + id)) })
const saveState = async () => { const k = host.key(); if (k && state) { const row = await rowOf(k, 'state', state); await idb.tx(['sync'], s => { s('sync').put(row) }) } }
const setBase = async (id: string, b: Base) => { bases.set(id, b); const k = host.key(); if (k) { const row = await rowOf(k, 'c:' + id, b); await idb.tx(['sync'], s => { s('sync').put(row) }) } }
const dropBase = async (id: string) => { bases.delete(id); await idb.tx(['sync'], s => { s('sync').delete('c:' + id) }) }

/** After unlocking: read what Drive last had, and find what changed here since. */
export const load = async (k: CryptoKey) => {
  const rows = await idb.all<idb.Row>('sync'), first = rows.find(r => r.id === 'state')
  if (!first) return
  state = await open<State>(k, first, 'sync:state'); cloud = await importKey(unb64(state.key))
  bases = new Map(await Promise.all(rows.filter(r => r.id !== 'state').map(async r => [r.id.slice(2), await open<Base>(k, r, 'sync:' + r.id)] as const)))
  recount()
  if (!drive.getToken() && state.token) drive.setToken(state.token)
  phase = drive.getToken() ? 'ok' : 'reconnect'
}
const recount = () => { dirty = new Set(host.clientIds().filter(id => { const b = bases.get(id); return !b || !sameFile(b.list, host.file(id)!) })) }
export const forget = () => { turn++; running = undefined; drive.cancel(); clearTimeout(timer); timer = undefined; state = undefined; cloud = undefined; bases = new Map(); dirty = new Set(); phase = 'off'; problem = '' }

/** Something changed in these clients. The upload follows shortly, so typing does not send every letter. */
export const touched = (ids: Iterable<string>) => {
  if (!state) return
  for (const id of ids) dirty.add(id)
  timer ??= setTimeout(() => { timer = undefined; void run() }, 1500)
}

// ---- things that must not happen in the middle of a sync
let queue: Promise<void> = Promise.resolve()
/** Stops the sync at its next step, does the work, and lets it start over. */
export const exclusive = async <T>(work: () => Promise<T>): Promise<T> => {
  const before = queue
  let free = () => {}
  queue = new Promise(r => { free = r }); held++; stop = true
  try { await before; if (running) drive.cancel(); while (running) await running; return await work() } finally { free(); held--; if (!held) { stop = false; if (state) timer ??= setTimeout(() => { timer = undefined; void run() }, 100) } }
}
/** A client was deleted here. Returns the change to save in the same step as the deletion. */
export const deleting = async (id: string) => {
  const k = host.key()
  if (!state || !k) return () => {}
  const next = { ...state, gone: [...new Set([...state.gone, id])], revive: state.revive.filter(x => x !== id) }, row = await rowOf(k, 'state', next)
  return (s: (n: 'sync') => IDBObjectStore) => { s('sync').put(row); s('sync').delete('c:' + id); state = next; bases.delete(id); dirty.delete(id) }
}
/** Everything here is about to be replaced by an older copy. What the copy does not have is not deleted in Drive: it comes back. */
export const restoring = async (list: Rec[], revive: boolean) => {
  const k = host.key()
  if (!state || !k) return { save: () => {}, done: () => {} }
  const ids = new Set(list.map(r => r.id)), clients = list.filter(r => r.kind === 'client').map(r => r.id)
  const next: State = revive ? { ...state, revive: [...new Set([...state.revive, ...clients])], gone: state.gone.filter(x => !clients.includes(x)) } : state
  const kept = new Map([...bases].filter(([id]) => ids.has(id)).map(([id, b]) => [id, { ...b, rev: '', list: b.list.filter(r => ids.has(r.id)) }]))
  const rows = await Promise.all([rowOf(k, 'state', next), ...[...kept].map(([id, b]) => rowOf(k, 'c:' + id, b))])
  return { save: (s: (n: 'sync') => IDBObjectStore) => { s('sync').clear(); rows.forEach(r => s('sync').put(r)) }, done: () => { state = next; bases = kept; recount() } }
}

// ---- connecting
interface KeyFile { app: 'wedge'; format: 1; salt: string; iter: number; iv: string; ct: string; about: { iv: string; ct: string } }
export type Joined = { ok: true } | { ok: false; why: 'code' | 'account' | 'empty' }
const readKey = async (f: DriveFile, code: string): Promise<{ raw: Bytes; therapist: string } | undefined> => {
  const k = JSON.parse(new TextDecoder().decode(await drive.download(f.id))) as KeyFile
  if (k.app !== 'wedge' || k.format !== 1 || !(k.iter > 0 && k.iter <= 5_000_000)) throw new Error('unknown key file')
  let raw: Bytes
  try { raw = await unwrap({ salt: unb64(k.salt), iter: k.iter, iv: unb64(k.iv), ct: unb64(k.ct) }, cleanRecovery(code)) } catch { return undefined }
  const about = await open<{ therapist: string }>(await importKey(raw), { iv: unb64(k.about.iv), ct: unb64(k.about.ct) }, 'about')
  return { raw, therapist: about.therapist }
}
const writeKey = async (folder: string, raw: Bytes, keyId: string) => {
  const w = await wrap(raw, host.recovery()), about = await seal(await importKey(raw), { therapist: host.therapist() }, 'about')
  const f: KeyFile = { app: 'wedge', format: 1, salt: b64(w.salt), iter: w.iter, iv: b64(w.iv), ct: b64(w.ct), about: { iv: b64(about.iv), ct: b64(about.ct) } }
  await drive.create(folder, { t: 'key', k: keyId }, new Blob([JSON.stringify(f)]))
}
const folderOf = async (files: DriveFile[]) => (files.find(f => f.t === 'folder') ?? await drive.createFolder()).id

/** Uses the token that Google just gave. `code` is needed only when the Drive already belongs to a device with another recovery code. */
export const connect = (code?: string): Promise<Joined> => exclusive(async () => {
  const user = await drive.whoAmI()
  if (state) {
    if (user.permissionId !== state.who) { drive.setToken(undefined); show('reconnect'); return { ok: false, why: 'account' } }
    // A key file of another device stands first when both were connected at the same moment, or Drive was cleared and set up again.
    const first = (await drive.list()).find(f => f.t === 'key')
    if (!first || first.k === state.keyId) { state = { ...state, token: drive.getToken() }; await saveState(); show('ok'); return { ok: true } }
  }
  let files = await drive.list(), found = files.find(f => f.t === 'key'), raw: Bytes | undefined, keyId = found?.k ?? ''
  if (!found) {
    const mine = random(32), id = crypto.randomUUID()
    await writeKey(await folderOf(files), mine, id)
    files = await drive.list(); found = files.find(f => f.t === 'key')
    if (!found || found.k === id) { raw = mine; keyId = id } else keyId = found.k
  }
  if (!raw) {
    const got = await readKey(found!, host.recovery()) ?? (code ? await readKey(found!, code) : undefined)
    if (!got) return { ok: false, why: 'code' }
    raw = got.raw
    if (code && cleanRecovery(code) !== host.recovery() && !await readKey(found!, host.recovery())) await host.adoptRecovery(cleanRecovery(code))
  }
  await begin(raw, keyId, user); return { ok: true }
})
const begin = async (raw: Bytes, keyId: string, user: { emailAddress: string; permissionId: string }) => {
  await idb.tx(['sync'], s => { s('sync').clear() })
  state = { key: b64(raw), keyId, who: user.permissionId, email: user.emailAddress, gone: state?.gone ?? [], revive: [], token: drive.getToken() }
  cloud = await importKey(raw); bases = new Map(); recount(); await saveState(); show('ok')
}
/** A new device: opens the Drive with the recovery code, and lets the store create itself around it. */
export const join = async (code: string, create: (therapist: string, recovery: string) => Promise<void>): Promise<Joined> => {
  const user = await drive.whoAmI(), first = (await drive.list()).find(f => f.t === 'key')
  if (!first) return { ok: false, why: 'empty' }
  const got = await readKey(first, code)
  if (!got) return { ok: false, why: 'code' }
  await create(got.therapist, cleanRecovery(code)); await begin(got.raw, first.k, user); void run()
  return { ok: true }
}
/** Stops the sync on this device. The files stay in Drive. */
export const disconnect = () => exclusive(async () => { await idb.tx(['sync'], s => { s('sync').clear() }); drive.setToken(undefined); forget(); host.changed() })

// ---- the sync itself
class Stopped extends Error {}
export const run = (): Promise<void> => {
  if (!state || held) return running ?? Promise.resolve()
  if (running) { again = true; return running }
  const go = async () => {
    show('busy')
    const mine = turn
    try {
      let turns = 0
      do { again = false; await pass() } while ((again || dirty.size) && ++turns < 5)
      if (mine !== turn) return
      state!.last = Date.now(); state!.filled = true; await saveState(); show('ok'); host.changed()
      if (dirty.size) touched([])
    } catch (e) {
      if (e instanceof Stopped || stop || mine !== turn) return
      console.warn(e)
      const why = e instanceof DriveError ? e.why : e instanceof Trouble ? e.message : ''
      if (why === 'reconnect') show('reconnect'); else if (['offline', 'busy', 'missing'].includes(why)) show('offline'); else show('problem', why)
    }
  }
  const mine: Promise<void> = go().finally(() => { if (running !== mine) return; running = undefined; if (again && phase === 'offline') { again = false; touched([]) } })
  return running = mine
}
/** 'key': the Drive now belongs to another key. 'update': written by a newer version. 'broken': some files cannot be opened. */
class Trouble extends Error {}

const pass = async () => {
  const s = state!, k = cloud!, mine = turn
  const step = () => { if (stop || mine !== turn || !host.key()) throw new Stopped() }
  let broken = false
  /** Nothing when the file is damaged. One damaged file must not keep the others from syncing. */
  const read = async (id: string, bytes: Bytes): Promise<Rec[] | undefined> => {
    let v: { format: number; list: Rec[] }
    try { v = await open(k, drive.unpack(bytes), 'client:' + id) } catch (e) { console.warn(e); return undefined }
    if (v.format !== 1) throw new Trouble('update')
    return v.list
  }
  let files = await drive.list(); step()
  const folder = await folderOf(files), first = files.find(f => f.t === 'key')
  if (first && first.k !== s.keyId) throw new Trouble('key')
  if (!first) await writeKey(folder, unb64(s.key), s.keyId)
  const eraseClient = async (id: string) => { for (const f of files) if ((f.t === 'client' && f.i === id) || (f.t === 'photo' && f.c === id)) { await drive.erase(f.id); step() } files = files.filter(f => !((f.t === 'client' && f.i === id) || (f.t === 'photo' && f.c === id))) }

  // Clients that were deleted, here or on another device. The mark stays in Drive, with a random id only, for devices that were away.
  const marks = files.filter(f => f.t === 'gone')
  for (const f of marks) {
    if (state!.revive.includes(f.i)) { await drive.erase(f.id); step(); continue }
    if (host.file(f.i) || bases.has(f.i)) { await host.purge(f.i); await dropBase(f.i); dirty.delete(f.i); step() }
    await eraseClient(f.i)
  }
  if (state!.revive.length) { state = { ...state!, revive: [] }; await saveState(); step() }
  for (const id of state!.gone) {
    if (!marks.some(f => f.i === id)) { await drive.create(folder, { t: 'gone', i: id, k: s.keyId }, new Blob(['-'])); step() }
    await eraseClient(id)
    state = { ...state!, gone: state!.gone.filter(x => x !== id) }; await saveState(); step()
  }

  // Changes from other devices.
  const inDrive = new Map<string, DriveFile[]>()
  for (const f of files) if (f.t === 'client' && f.k === s.keyId) inDrive.set(f.i, [...(inDrive.get(f.i) ?? []), f])
  for (const [id, copies] of inDrive) {
    const main = copies[0], b = bases.get(id)
    // Two files for one client: both were created at the same moment. They are joined, and one stays.
    for (const f of copies.slice(1)) { const list = await read(id, await drive.download(f.id)); step(); if (list) bring(id, undefined, list); dirty.add(id) }
    if (!b || b.file !== main.id || b.rev !== main.rev) {
      const list = await read(id, await drive.download(main.id)); step()
      if (!list) { if (host.file(id)) { await setBase(id, { file: main.id, rev: main.rev, list: [] }); dirty.add(id) } else broken = true; continue }
      bring(id, b?.list, list)
      // The device must hold the result before it remembers that Drive has it. Otherwise closing the app now would look like a change made here.
      await host.settled(); step()
      await setBase(id, { file: main.id, rev: main.rev, list })
      if (sameFile(list, host.file(id) ?? [])) { if (copies.length < 2) dirty.delete(id) } else dirty.add(id)
    }
    if (copies.length > 1) { await push(id); for (const f of copies.slice(1)) { await drive.erase(f.id); step() } }
  }
  // A file that is no longer in Drive, without a deletion mark, was removed by hand. It is uploaded again.
  for (const [id, b] of bases) if (!inDrive.has(id)) {
    const f = await drive.look(b.file); step()
    if (!f) { await dropBase(id); if (host.file(id)) dirty.add(id) }
  }

  // Pictures go up before the client file that mentions them.
  const up = new Set(files.filter(f => f.t === 'photo' && f.k === s.keyId).map(f => f.i)), here = new Set(await idb.keys('photos'))
  const send = async (p: { id: string; clientId: string }) => {
    if (up.has(p.id) || !here.has(p.id)) return
    const bytes = await host.picture(p.id); step()
    if (!bytes) return
    await drive.create(folder, { t: 'photo', i: p.id, c: p.clientId, k: s.keyId }, drive.pack(await sealBytes(k, bytes, 'photo:' + p.id))); up.add(p.id); step()
  }
  async function push(id: string) {
    await host.settled(); step()
    const list = host.file(id), b = bases.get(id)
    if (!list) { dirty.delete(id); return }
    if (b && sameFile(b.list, list)) { dirty.delete(id); return }
    dirty.delete(id) // a change from here on marks it again
    try {
      const body = drive.pack(await seal(k, { format: 1, list }, 'client:' + id))
      const f = b ? await drive.update(b.file, body) : await drive.create(folder, { t: 'client', i: id, k: s.keyId }, body)
      step()
      // Drive has no "only if unchanged", so look back: a version that is not the one known here came from another device in between.
      const prev = b?.rev ? await drive.before(f.id, f.rev) : undefined
      const missed = prev && prev !== b!.rev ? await read(id, await drive.download(f.id, prev)) : undefined
      step()
      if (missed && host.file(id)) { bring(id, b!.list, missed); await host.settled(); step() }
      if (host.file(id)) await setBase(id, { file: f.id, rev: f.rev, list })
      if (!sameFile(list, host.file(id) ?? list)) dirty.add(id)
      const still = new Set(picturesOf(host.file(id) ?? list))
      for (const p of picturesOf(b?.list ?? [])) if (!still.has(p)) for (const x of files) if (x.t === 'photo' && x.i === p) await drive.erase(x.id)
    } catch (e) { dirty.add(id); throw e }
    step()
  }
  for (const p of host.pictures()) if (dirty.has(p.clientId)) await send(p)
  for (const id of [...dirty]) await push(id)
  for (const p of host.pictures()) await send(p)

  // Pictures from other devices.
  const stored = new Set(await idb.keys('photos')), wanted = new Map(host.pictures().map(p => [p.id, p]))
  for (const f of files) if (f.t === 'photo' && f.k === s.keyId && wanted.has(f.i) && !stored.has(f.i)) {
    const sealed = drive.unpack(await drive.download(f.id)); step()
    let bytes: Bytes
    try { bytes = await openBytes(k, sealed, 'photo:' + f.i) } catch (e) { console.warn(e); broken = true; continue }
    await host.keepPicture(f.i, bytes); stored.add(f.i); step()
  }
  // Left behind by an upload that never finished. A fresh one may still be waiting for its client file.
  const now = new Set(host.pictures().map(p => p.id))
  for (const f of files) if (f.t === 'photo' && f.k === s.keyId && !now.has(f.i) && Date.now() - f.created > 86_400_000) { await drive.erase(f.id); step() }
  if (broken) throw new Trouble('broken')
}
const bring = (id: string, base: Rec[] | undefined, remote: Rec[]) => {
  const now = host.file(id) ?? [], { list, joined } = merge(base, now, remote)
  if (!sameFile(now, list)) host.replaceFile(id, list, joined)
}
