// The one place that touches data. Records live decrypted in memory while the app is open, and only encrypted on the device.
import * as idb from './idb'
import { cleanRecovery, importKey, newRecovery, open, openBytes, random, seal, sealBytes, unwrap, wrap, b64, unb64, type Bytes } from './crypto'
import type { Assessment, Client, Log, Photo, Rec, Settings, Treatment } from './types'
import * as sync from './sync'
import * as drive from './drive'
import type { Shot } from './photo'
import { SCHEMA } from './schema'
import { buildDoc, healthOf } from './form'
import { age, DAY, day, nice, spanDays, today } from './dates'

export type Phase = 'loading' | 'new' | 'locked' | 'open'
interface State { phase: Phase; version: number; saving: boolean; error: string }
let state: State = { phase: 'loading', version: 0, saving: false, error: '' }
let recs = new Map<string, Rec>()
let key: CryptoKey | null = null
let unsnapped = false
const subs = new Set<() => void>()
const set = (p: Partial<State>) => { state = { ...state, ...p, version: state.version + 1 }; subs.forEach(f => f()) }
export const subscribe = (f: () => void) => { subs.add(f); return () => { subs.delete(f) } }
export const getState = () => state

// ---- saving: the newest version of each record waits here until it is on the device
const waiting = new Map<string, Rec | null>() // null: to be removed from the device
let pumping: Promise<void> | null = null
const pump = () => pumping ??= (async () => {
  try {
    while (waiting.size) {
      const batch = [...waiting], k = key!
      const rows = await Promise.all(batch.flatMap(([, r]) => r ? [r] : []).map(async r => ({ id: r.id, ...(await seal(k, r, r.id)) })))
      await idb.tx(['records'], s => { rows.forEach(r => s('records').put(r)); batch.forEach(([id, r]) => { if (!r) s('records').delete(id) }) })
      for (const [id, r] of batch) if (waiting.get(id) === r) waiting.delete(id)
    }
    set({ saving: false, error: '' })
  } catch (e) {
    console.error(e)
    set({ saving: false, error: 'השמירה במכשיר נכשלה. ייתכן שנגמר המקום. השינויים האחרונים עדיין פתוחים כאן: אין לסגור את האפליקציה לפני ניסיון נוסף.' })
  } finally { pumping = null }
})()
export const retry = () => { set({ saving: true }); return pump() }
export const flush = async () => { while (pumping) await pumping; if (waiting.size) await pump(); if (waiting.size) throw new Error('save failed') }
const put = (...list: Rec[]) => {
  if (!key) throw new Error('locked')
  for (const r of list) {
    const old = recs.get(r.id)
    if (old?.kind === 'assessment' && old.status === 'signed') throw new Error('signed assessments are locked')
    recs.set(r.id, r); waiting.set(r.id, r)
  }
  unsnapped = true
  set({ saving: true })
  void pump()
  sync.touched(list.flatMap(owner))
}
/** The client whose file this record is in. */
const owner = (r: Rec) => r.kind === 'client' ? [r.id] : 'clientId' in r ? [r.clientId] : []
const remove = async (ids: string[]) => {
  const files = ids.flatMap(i => { const r = recs.get(i); return r ? owner(r) : [] })
  ids.forEach(i => { recs.delete(i); waiting.set(i, null) })
  unsnapped = true; set({ saving: true }); void pump(); sync.touched(files)
  await flush()
}
const uid = () => crypto.randomUUID()
const log = (clientId: string, act: string): Log => ({ id: uid(), kind: 'log', clientId, at: Date.now(), act })
/** Marks that there is something new to put in a backup file. */
const touch = (): Settings => ({ ...settings(), lastChange: Date.now() })

// ---- reading
export const settings = () => recs.get('settings') as Settings
export const client = (id: string) => { const r = recs.get(id); return r?.kind === 'client' ? r : undefined }
export const assessment = (id: string) => { const r = recs.get(id); return r?.kind === 'assessment' ? r : undefined }
export const clients = () => [...recs.values()].filter((r): r is Client => r.kind === 'client')
export const assessments = (clientId: string) => [...recs.values()].filter((r): r is Assessment => r.kind === 'assessment' && r.clientId === clientId)
  .sort((a, b) => (b.signedAt ?? b.created) - (a.signedAt ?? a.created))
/** Unfinished assessments of active clients, the last one touched first. */
export const openDrafts = () => [...recs.values()].filter((r): r is Assessment => r.kind === 'assessment' && r.status === 'draft' && !client(r.clientId)?.archived).sort((a, b) => b.updated - a.updated)
export const logs = (clientId: string) => [...recs.values()].filter((r): r is Log => r.kind === 'log' && r.clientId === clientId).sort((a, b) => b.at - a.at)
export const treatment = (id: string) => { const r = recs.get(id); return r?.kind === 'treatment' ? r : undefined }
export const treatments = (clientId: string) => [...recs.values()].filter((r): r is Treatment => r.kind === 'treatment' && r.clientId === clientId)
  .sort((a, b) => b.date.localeCompare(a.date) || b.created - a.created)
const photos = () => [...recs.values()].filter((r): r is Photo => r.kind === 'photo')
export const profilePhoto = (clientId: string) => photos().filter(p => p.role === 'profile' && p.clientId === clientId).sort((a, b) => b.at - a.at)[0]
const place = (p: Photo) => p.role === 'start' ? -2 : p.role === 'end' ? -1 : p.after ? spanDays(p.after) : 0
export const treatmentPhotos = (treatmentId: string) => photos().filter(p => p.treatmentId === treatmentId)
  .sort((a, b) => place(a) - place(b) || a.at - b.at)
/** The signed correction that took the place of this assessment, if there is one. */
export const correctedBy = (a: Assessment) => assessments(a.clientId).find(x => x.status === 'signed' && x.replaces === a.id)
/** Earlier signed assessments that this one can be compared to, newest first. */
export const earlier = (a: Assessment) => assessments(a.clientId).filter(x => x.id !== a.id && x.status === 'signed' &&
  (x.signedAt ?? 0) < (a.signedAt ?? Infinity) && (x.id === a.replaces || !correctedBy(x)))
export const visitDate = (a: Assessment) => String(a.v.date || today(new Date(a.signedAt ?? a.created)))

const digits = (s: string) => s.replace(/\D/g, '').replace(/^972/, '0')
export const samePhone = (phone: string, except?: string) => { const d = digits(phone); return d.length < 7 ? undefined : clients().find(c => c.id !== except && digits(c.phone) === d) }
export const search = (q: string, archived: boolean) => {
  const words = q.trim().toLocaleLowerCase('he').split(/\s+/).filter(Boolean), num = digits(q), justNumber = /^[\d\s+()-]+$/.test(q.trim())
  return clients().filter(c => c.archived === archived && (!words.length ||
    (justNumber ? num.length > 0 && digits(c.phone).includes(num) : words.every(w => c.name.toLocaleLowerCase('he').includes(w)))))
    .sort((a, b) => b.updated - a.updated)
}

// ---- opening and locking
export const boot = async () => set({ phase: (await idb.get<idb.Vault>('meta', 'vault')) ? 'locked' : 'new' })
const makeVault = async (raw: Bytes, code: string, recovery: string): Promise<idb.Vault> => {
  const [c, r] = await Promise.all([wrap(raw, code), wrap(raw, recovery)])
  return { id: 'vault', code: c, recovery: r }
}
const start = async (code: string, base: Rec[], s: Settings, before?: (k: CryptoKey) => Promise<void>) => {
  if (await idb.get('meta', 'vault')) throw new Error('vault exists')
  const raw = random(32), vault = await makeVault(raw, code, s.recovery), k = await importKey(raw)
  const list: Rec[] = [...base.filter(r => r.kind !== 'settings'), s]
  await idb.tx(['photos'], st => { st('photos').clear() })
  await before?.(k)
  const rows = await Promise.all(list.map(async r => ({ id: r.id, ...(await seal(k, r, r.id)) })))
  await idb.tx(['meta', 'records', 'snapshots', 'sync'], st => { st('records').clear(); st('sync').clear(); st('snapshots').clear(); st('meta').add(vault); rows.forEach(r => st('records').put(r)) })
  key = k; recs = new Map(list.map(r => [r.id, r])); unsnapped = true
  set({ phase: 'open', error: '' })
}
export const setup = (code: string, therapist: string, recovery: string) =>
  start(code, [], { id: 'settings', kind: 'settings', therapist, recovery, lockMinutes: 15, created: Date.now() })
export { newRecovery }

const load = async (raw: Bytes) => {
  const k = await importKey(raw)
  const list = await Promise.all((await idb.all<idb.Row>('records')).map(r => open<Rec>(k, r, r.id)))
  await endClosing()
  key = k; recs = new Map(list.map(r => [r.id, r]))
  await sync.load(k)
  set({ phase: 'open', error: '' })
  await autoSnapshot(true)
  if (sync.connected() && drive.takeFresh()) void sync.connect().catch(console.error); else void sync.run()
}
/** False when the code is wrong. Any other problem throws. */
const tryOpen = async (which: 'code' | 'recovery', secret: string) => {
  const v = (await idb.get<idb.Vault>('meta', 'vault'))!
  try { return await unwrap(v[which], secret) } catch { return null }
}
export const unlock = async (code: string) => { const raw = await tryOpen('code', code); if (!raw) return false; await load(raw); return true }
export const unlockWithRecovery = async (recovery: string, code: string) => {
  const rec = cleanRecovery(recovery), raw = await tryOpen('recovery', rec)
  if (!raw) return false
  await saveCode(raw, code); await load(raw); return true
}
const saveCode = async (raw: Bytes, code: string) => {
  const v = (await idb.get<idb.Vault>('meta', 'vault'))!, c = await wrap(raw, code)
  await idb.tx(['meta'], s => s('meta').put({ ...v, code: c }))
}
export const changeCode = async (old: string, code: string) => { const raw = await tryOpen('code', old); if (!raw) return false; await saveCode(raw, code); return true }
export const lock = async (): Promise<void> => {
  if (state.phase !== 'open') return
  try { await flush() } catch { return } // stay open: locking now would lose the last changes
  try { await autoSnapshot() } catch (e) { console.error(e) }
  if (waiting.size) return lock()
  // The screen locks now. The last changes get a short while to reach Drive before the data leaves the memory.
  set({ phase: 'locked' })
  if (sync.waiting() && drive.getToken() && navigator.onLine !== false) {
    let stop = () => {}
    const time = new Promise<void>(r => { stop = r; setTimeout(r, 20_000) })
    cutShort = stop
    closing = Promise.race([sync.run(), time]).then(forgetAll)
    await closing
  } else forgetAll()
}
let closing: Promise<void> | undefined, cutShort = () => {}
const forgetAll = () => { sync.forget(); key = null; recs = new Map(); waiting.clear(); closing = undefined }
const endClosing = async () => { cutShort(); await closing }

// ---- client files
export type ClientFields = Pick<Client, 'name' | 'phone' | 'birth' | 'notes' | 'alerts'>
export const addClient = (f: ClientFields) => {
  const now = Date.now(), c: Client = { id: uid(), kind: 'client', ...f, archived: false, created: now, updated: now }
  put(c, log(c.id, 'התיק נפתח'), touch()); return c.id
}
const FIELD_NAMES: Record<keyof ClientFields, string> = { name: 'שם', phone: 'טלפון', birth: 'תאריך לידה', notes: 'הערות כלליות', alerts: 'אזהרות ורגישויות' }
/** `from` is what the form showed when it opened, so a field that was not touched does not undo a change from another device. */
export const editClient = (id: string, f: ClientFields, from: ClientFields = client(id)!) => {
  const c = client(id)!, changed = (Object.keys(FIELD_NAMES) as (keyof ClientFields)[]).filter(k => f[k] !== from[k] && f[k] !== c[k])
  if (changed.length) put({ ...c, ...Object.fromEntries(changed.map(k => [k, f[k]])), updated: Date.now() }, log(id, 'עודכנו פרטים: ' + changed.map(k => FIELD_NAMES[k]).join(', ')), touch())
}
export const archive = (id: string, archived: boolean) => put({ ...client(id)!, archived, updated: Date.now() }, log(id, archived ? 'הועבר לארכיון' : 'הוחזר מהארכיון'), touch())
export const viewed = (id: string) => {
  const act = 'התיק נפתח לצפייה', last = logs(id).find(l => l.act === act)
  if (!last || Date.now() - last.at > 600_000) put(log(id, act))
}
export const exported = (id: string, what: string) => put(log(id, what))
/** Removes the file from the live data and from every copy kept on this device. */
export const deleteClient = (id: string) => sync.exclusive(async () => { await purge(id, await sync.deleting(id)); put(touch()) })
const purge = async (id: string, also: (s: (n: 'sync') => IDBObjectStore) => void = () => {}) => {
  await flush()
  const pics = new Set(photos().filter(p => p.clientId === id).map(p => p.id))
  const ids = new Set([...recs.values()].filter(r => r.id === id || ('clientId' in r && r.clientId === id)).map(r => r.id))
  const snaps = (await idb.all<idb.Snapshot>('snapshots')).map(s => ({ ...s, clients: s.rows.some(r => r.id === id) ? s.clients - 1 : s.clients, rows: s.rows.filter(r => !ids.has(r.id)) }))
  // Entries that existed only in an older copy are matched by opening it.
  for (const s of snaps) {
    const keep = await Promise.all(s.rows.map(async r => { const v = await open<Rec>(key!, r, r.id); if (!('clientId' in v && v.clientId === id)) return true; if (v.kind === 'photo') pics.add(v.id); return false }))
    s.rows = s.rows.filter((_, i) => keep[i])
  }
  snaps.forEach(s => { s.photos = s.photos?.filter(p => !pics.has(p)) })
  await idb.tx(['records', 'snapshots', 'photos', 'sync'], s => { also(s); ids.forEach(i => s('records').delete(i)); snaps.forEach(x => s('snapshots').put(x)); pics.forEach(i => s('photos').delete(i)) })
  ids.forEach(i => { recs.delete(i); waiting.delete(i) })
  set({})
}

// ---- assessments
export const startAssessment = (clientId: string) => {
  const list = assessments(clientId), open = list.find(a => a.status === 'draft' && !a.replaces)
  if (open) return open.id
  const c = client(clientId)!, prev = list.find(a => a.status === 'signed' && !correctedBy(a)), now = Date.now(), n = age(c.birth)
  const health = prev ? healthOf(prev) : {}
  const a: Assessment = {
    id: uid(), kind: 'assessment', clientId, schema: SCHEMA, status: 'draft', plan: [{}], sig: [], created: now, updated: now,
    v: { ...health, therapist: settings().therapist, client: c.name, date: today(), ...(n === null ? {} : { age: String(n) }) },
    ...(prev && Object.keys(health).length ? { prefilledFrom: prev.id, confirmed: false } : {}),
  }
  put(a, log(clientId, 'נפתח אבחון חדש'), touch()); return a.id
}
export const correct = (id: string) => {
  const s = assessment(id)!, open = assessments(s.clientId).find(a => a.status === 'draft' && a.replaces === id)
  if (open) return open.id
  const now = Date.now()
  const { signedAt: _s, doc: _d, prefilledFrom: _p, confirmed: _c, ...rest } = s
  const a: Assessment = { ...rest, id: uid(), status: 'draft', sig: [], replaces: id, created: now, updated: now, plan: s.plan.length ? s.plan : [{}] }
  put(a, log(s.clientId, `נפתח תיקון לאבחון מ-${day(s.signedAt!)}`), touch()); return a.id
}
/** Any change to the answers clears the signature: a signature belongs to what was on the screen. */
export const editDraft = (id: string, p: Partial<Pick<Assessment, 'v' | 'plan' | 'sig' | 'confirmed'>>) => {
  const a = assessment(id)!
  put({ ...a, ...p, sig: p.sig ?? [], updated: Date.now() }, touch())
}
export const prefillNote = (a: Assessment) => {
  const p = a.prefilledFrom && assessment(a.prefilledFrom)
  return p ? `התשובות הועתקו מהאבחון של ${day(p.signedAt!)} ואושרו מחדש במפגש הזה.` : undefined
}
export const sign = async (id: string) => {
  const a = assessment(id)!, now = Date.now()
  if (!a.sig.length) throw new Error('signature required')
  if (a.prefilledFrom && !a.confirmed) throw new Error('approval required')
  const full = { ...a, v: { ...a.v, date: a.v.date || today() } }
  put({ ...full, status: 'signed', signedAt: now, updated: now, doc: buildDoc(full, prefillNote(a)) },
    { ...client(a.clientId)!, updated: now }, log(a.clientId, a.replaces ? 'נחתם תיקון לאבחון' : 'נחתם אבחון'), touch())
  await flush()
}
export const deleteDraft = async (id: string) => {
  const a = assessment(id)!
  if (a.status !== 'draft') throw new Error('signed assessments are locked')
  await remove([id]); put(log(a.clientId, 'טיוטת אבחון נמחקה'), touch())
}

// ---- treatments and pictures
export const addTreatment = (clientId: string) => {
  const now = Date.now(), t: Treatment = { id: uid(), kind: 'treatment', clientId, date: today(), text: '', created: now, updated: now }
  put(t, { ...client(clientId)!, updated: now }, log(clientId, 'נוסף טיפול'), touch()); return t.id
}
export const editTreatment = (id: string, p: Partial<Pick<Treatment, 'date' | 'text'>>) => put({ ...treatment(id)!, ...p, updated: Date.now() }, touch())
/** The pictures stay encrypted on the device until the last automatic copy that shows them is gone. */
export const deleteTreatment = async (id: string) => {
  const t = treatment(id)!
  await remove([id, ...treatmentPhotos(id).map(p => p.id)])
  put(log(t.clientId, `נמחק טיפול מ-${nice(t.date)}`), touch())
}
const PHOTO_NAMES: Record<Photo['role'], string> = { profile: 'תמונת פרופיל', start: 'תמונה מתחילת הטיפול', end: 'תמונה מסוף הטיפול', follow: 'תמונת מעקב' }
const arriving = new Set<string>()
const aadOf = (id: string) => 'photo:' + id
export const addPhoto = async (p: Pick<Photo, 'clientId' | 'role' | 'treatmentId' | 'after'>, shot: Shot) => {
  const id = uid(), old = p.role === 'profile' ? photos().filter(x => x.role === 'profile' && x.clientId === p.clientId) : []
  arriving.add(id)
  try {
    const row = { id, ...(await sealBytes(key!, shot.bytes, aadOf(id))) }
    await idb.tx(['photos'], s => { s('photos').put(row) })
    // The treatment may have been deleted, or the app locked, while the picture was being saved.
    if (!key || !client(p.clientId) || (p.treatmentId && !treatment(p.treatmentId))) { await idb.tx(['photos'], s => { s('photos').delete(id) }); return }
    put({ id, kind: 'photo', ...p, w: shot.w, h: shot.h, at: Date.now() }, log(p.clientId, 'נוספה ' + PHOTO_NAMES[p.role]), touch())
  } finally { arriving.delete(id) }
  if (old.length) await remove(old.map(x => x.id))
}
export const editPhoto = (id: string, after: Photo['after']) => { const p = recs.get(id); if (p?.kind === 'photo') put({ ...p, after }, touch()) }
export const deletePhoto = async (id: string) => {
  const p = recs.get(id)
  if (p?.kind !== 'photo') return
  await remove([id]); put(log(p.clientId, 'נמחקה ' + PHOTO_NAMES[p.role]), touch())
}
export const readPhoto = async (id: string): Promise<Bytes | null> => {
  const k = key, row = await idb.get<idb.Row>('photos', id)
  return k && row ? openBytes(k, row, aadOf(id)) : null
}
/** Removes pictures that neither the live data nor any automatic copy mentions. */
const sweep = async () => {
  const stored = await idb.keys('photos'), used = new Set((await copies()).flatMap(s => s.photos ?? []))
  const gone = stored.filter(i => !used.has(i) && !recs.has(i) && !arriving.has(i))
  if (key && gone.length) await idb.tx(['photos'], s => gone.forEach(i => s('photos').delete(i)))
}

// ---- settings
export const editSettings = (p: Partial<Pick<Settings, 'therapist' | 'lockMinutes'>>) => put({ ...settings(), ...p })

// ---- copies on this device
const KEEP_DAILY = 7, KEEP_BEFORE = 3
export const snapshot = async (reason: idb.Snapshot['reason']) => {
  await flush()
  const rows = await idb.all<idb.Row>('records'), at = Date.now()
  const s: idb.Snapshot = { id: reason === 'daily' ? 'daily-' + today() : 'before-' + at, at, reason, clients: clients().length, rows, photos: photos().map(p => p.id) }
  const old = (await copies()).filter(x => x.reason === reason && x.id !== s.id).slice((reason === 'daily' ? KEEP_DAILY : KEEP_BEFORE) - 1)
  await idb.tx(['snapshots'], st => { st('snapshots').put(s); old.forEach(o => st('snapshots').delete(o.id)) })
  await sweep()
}
export const copies = async () => (await idb.all<idb.Snapshot>('snapshots')).sort((a, b) => b.at - a.at)
/** One copy a day, refreshed while there are changes. Yesterday's copy is never touched. */
export const autoSnapshot = async (opening = false) => {
  if (!key || (!unsnapped && !(opening && !(await idb.get('snapshots', 'daily-' + today()))))) return
  unsnapped = false
  try { await snapshot('daily') } catch (e) { unsnapped = true; throw e }
}
const replaceAll = (list: Rec[], bring?: (k: CryptoKey) => Promise<void>) => sync.exclusive(async () => {
  await snapshot('before')
  await bring?.(key!)
  const k = key!, s: Settings = { ...settings(), lastChange: Date.now() }, all: Rec[] = [...list.filter(r => r.kind !== 'settings'), s]
  const rows = await Promise.all(all.map(async r => ({ id: r.id, ...(await seal(k, r, r.id)) })))
  const known = await sync.restoring(all, !!bring)
  await idb.tx(['records', 'sync'], st => { st('records').clear(); rows.forEach(r => st('records').put(r)); known.save(st) })
  recs = new Map(all.map(r => [r.id, r])); known.done(); unsnapped = true; set({})
})
export const restoreCopy = async (id: string) => {
  const s = await idb.get<idb.Snapshot>('snapshots', id)
  if (!s) throw new Error('missing copy')
  await replaceAll(await Promise.all(s.rows.map(r => open<Rec>(key!, r, r.id))))
}

// ---- the backup file: everything, encrypted with the recovery code
// The first line holds the records. Each following line is one picture, so a large file is never held in memory at once.
interface Pair { iv: string; ct: string }
interface BackupFile extends Pair { app: 'wedge'; format: 1 | 2; created: number; salt: string; iter: number; data: Pair }
const pair = (s: { iv: Bytes; ct: Bytes }): Pair => ({ iv: b64(s.iv), ct: b64(s.ct) })
const unpair = (p: Pair) => ({ iv: unb64(p.iv), ct: unb64(p.ct) })
export const makeBackup = async (): Promise<Blob> => {
  await flush()
  const raw = random(32), w = await wrap(raw, settings().recovery), k = await importKey(raw), pics = photos().map(p => p.id)
  const data = await seal(k, [...recs.values()], 'wedge-backup')
  const f: BackupFile = { app: 'wedge', format: 2, created: Date.now(), salt: b64(w.salt), iter: w.iter, ...pair(w), data: pair(data) }
  const parts: Blob[] = [new Blob([JSON.stringify(f)])]
  for (const id of pics) {
    const bytes = await readPhoto(id)
    if (!bytes) throw new Error('missing picture ' + id)
    parts.push(new Blob(['\n' + JSON.stringify({ id, ...pair(await sealBytes(k, bytes, aadOf(id))) })]))
  }
  return new Blob(parts, { type: 'text/plain' })
}
async function* lines(file: Blob) {
  const reader = file.stream().getReader(), dec = new TextDecoder()
  let parts: string[] = []
  for (;;) {
    const { done, value } = await reader.read(), text = done ? dec.decode() : dec.decode(value, { stream: true }), cut = text.split('\n')
    parts.push(cut[0])
    for (const next of cut.slice(1)) { yield parts.join(''); parts = [next] }
    if (done) { if (parts.join('')) yield parts.join(''); return }
  }
}
export const backupSaved = () => put({ ...settings(), lastExport: Date.now() })
export const backupDue = () => {
  const s = settings(), out = Math.max(s.lastExport ?? 0, sync.status().last ?? 0)
  return clients().length > 0 && (s.lastChange ?? 0) > out && Date.now() - (out || s.created) > 7 * DAY
}
export interface Backup { created: number; list: Rec[]; bring: (k: CryptoKey) => Promise<void> }
export type ReadBackup = { ok: true; backup: Backup } | { ok: false; why: 'file' | 'newer' | 'code' }
export const readBackup = async (file: Blob, recovery: string): Promise<ReadBackup> => {
  let f: BackupFile
  const found = new Set<string>()
  try {
    let first = ''
    for await (const l of lines(file)) { if (!first) first = l; else if (l.endsWith('"}')) found.add(l.slice(7, 43)) } // {"id":"<36 letters>"
    f = JSON.parse(first); if (f.app !== 'wedge' || !f.data?.ct || !(f.iter > 0 && f.iter <= 5_000_000)) throw 0
  } catch { return { ok: false, why: 'file' } }
  if (f.format !== 1 && f.format !== 2) return { ok: false, why: 'newer' }
  let raw: Bytes
  try { raw = await unwrap({ salt: unb64(f.salt), iter: f.iter, ...unpair(f) }, cleanRecovery(recovery)) } catch { return { ok: false, why: 'code' } }
  try {
    const from = await importKey(raw), list = await open<Rec[]>(from, unpair(f.data), 'wedge-backup'), need = new Set(list.filter(r => r.kind === 'photo').map(r => r.id))
    if ([...need].some(id => !found.has(id))) return { ok: false, why: 'file' }
    const bring = async (k: CryptoKey) => {
      need.forEach(id => arriving.add(id))
      try {
        const have = new Set(await idb.keys('photos'))
        let first = true
        for await (const l of lines(file)) {
          if (first) { first = false; continue }
          const p = JSON.parse(l) as Pair & { id: string }
          if (!need.has(p.id) || have.has(p.id)) continue
          const row = { id: p.id, ...(await sealBytes(k, await openBytes(from, unpair(p), aadOf(p.id)), aadOf(p.id))) }
          await idb.tx(['photos'], s => { s('photos').put(row) })
        }
      } finally { need.forEach(id => arriving.delete(id)) }
    }
    return { ok: true, backup: { created: f.created, list, bring } }
  } catch { return { ok: false, why: 'file' } }
}
export const restoreFile = (b: Backup) => replaceAll(b.list, b.bring)
/** A new device: the file's data and recovery code, with a personal code chosen here. */
export const startFromFile = (b: Backup, code: string) => start(code, b.list, { ...(b.list.find(r => r.kind === 'settings') as Settings) }, b.bring)

// ---- Google Drive
/** Every record of one client. */
const fileOf = (id: string) => recs.has(id) ? [...recs.values()].filter(r => owner(r)[0] === id) : undefined
sync.attach({
  key: () => key, file: fileOf, clientIds: () => clients().map(c => c.id), pictures: photos, purge,
  settled: async () => { do await flush(); while (waiting.size) },
  replaceFile: (id, list, joined) => {
    const keep = new Set(list.map(r => r.id)), now = joined ? [...list, log(id, 'אוחדו שינויים שנעשו בשני מכשירים')] : list
    for (const r of fileOf(id) ?? []) if (!keep.has(r.id)) { recs.delete(r.id); waiting.set(r.id, null) }
    for (const r of now) if (recs.get(r.id) !== r) { recs.set(r.id, r); waiting.set(r.id, r) }
    unsnapped = true; set({ saving: true }); void pump()
  },
  picture: id => readPhoto(id),
  keepPicture: async (id, bytes) => { const row = { id, ...(await sealBytes(key!, bytes, aadOf(id))) }; await idb.tx(['photos'], s => { s('photos').put(row) }); set({}) },
  recovery: () => settings().recovery, therapist: () => settings().therapist,
  adoptRecovery: async code => {
    const v = (await idb.get<idb.Vault>('meta', 'vault'))!, w = await wrap(await unwrap(v.recovery, settings().recovery), code), row = { id: 'settings', ...(await seal(key!, { ...settings(), recovery: code }, 'settings')) }
    await idb.tx(['meta', 'records'], s => { s('meta').put({ ...v, recovery: w }); s('records').put(row) })
    recs.set('settings', { ...settings(), recovery: code }); set({})
  },
  changed: () => set({}),
})
export const driveStatus = sync.status
export const driveSync = sync.run
export const driveConnect = sync.connect
export const driveOff = sync.disconnect
export const driveSignIn = drive.signIn
export const driveToken = drive.setToken
/** Google came back in this same window. `take` marks it as handled. */
export const driveReturned = (take = false) => take ? drive.takeFresh() : drive.isFresh()
/** A new device: everything comes from Drive, with a personal code chosen here. */
export const startFromDrive = (recovery: string, code: string) =>
  sync.join(recovery, (therapist, rec) => start(code, [], { id: 'settings', kind: 'settings', therapist, recovery: rec, lockMinutes: 15, created: Date.now() }))
/** Pictures that are known here but have not arrived from Drive yet. */
export const missingPictures = async () => { const have = new Set(await idb.keys('photos')); return photos().filter(p => !have.has(p.id)).length }

/** Only for tests: forget everything in memory, as closing the app does. */
export const simulateClose = async () => { while (pumping) await pumping; sync.forget(); key = null; recs = new Map(); waiting.clear(); idb.forgetConnection(); set({ phase: 'loading' }) }
