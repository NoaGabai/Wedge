// The one place that touches data. Records live decrypted in memory while the app is open, and only encrypted on the device.
import * as idb from './idb'
import { cleanRecovery, importKey, newRecovery, open, random, seal, unwrap, wrap, b64, unb64, type Bytes } from './crypto'
import type { Assessment, Client, Log, Rec, Settings } from './types'
import { SCHEMA } from './schema'
import { buildDoc, healthOf } from './form'
import { age, DAY, day, today } from './dates'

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
const waiting = new Map<string, Rec>()
let pumping: Promise<void> | null = null
const pump = () => pumping ??= (async () => {
  try {
    while (waiting.size) {
      const batch = [...waiting.values()], k = key!
      const rows = await Promise.all(batch.map(async r => ({ id: r.id, ...(await seal(k, r, r.id)) })))
      await idb.tx(['records'], s => rows.forEach(r => s('records').put(r)))
      for (const r of batch) if (waiting.get(r.id) === r) waiting.delete(r.id)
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
const start = async (code: string, base: Rec[], s: Settings) => {
  if (await idb.get('meta', 'vault')) throw new Error('vault exists')
  const raw = random(32), vault = await makeVault(raw, code, s.recovery), k = await importKey(raw)
  const list: Rec[] = [...base.filter(r => r.kind !== 'settings'), s]
  const rows = await Promise.all(list.map(async r => ({ id: r.id, ...(await seal(k, r, r.id)) })))
  await idb.tx(['meta', 'records', 'snapshots'], st => { st('records').clear(); st('snapshots').clear(); st('meta').add(vault); rows.forEach(r => st('records').put(r)) })
  key = k; recs = new Map(list.map(r => [r.id, r])); unsnapped = true
  set({ phase: 'open', error: '' })
}
export const setup = (code: string, therapist: string, recovery: string) =>
  start(code, [], { id: 'settings', kind: 'settings', therapist, recovery, lockMinutes: 15, created: Date.now() })
export { newRecovery }

const load = async (raw: Bytes) => {
  const k = await importKey(raw)
  const list = await Promise.all((await idb.all<idb.Row>('records')).map(r => open<Rec>(k, r, r.id)))
  key = k; recs = new Map(list.map(r => [r.id, r]))
  set({ phase: 'open', error: '' })
  await autoSnapshot(true)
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
  key = null; recs = new Map(); set({ phase: 'locked' })
}

// ---- client files
export type ClientFields = Pick<Client, 'name' | 'phone' | 'birth' | 'notes' | 'alerts'>
export const addClient = (f: ClientFields) => {
  const now = Date.now(), c: Client = { id: uid(), kind: 'client', ...f, archived: false, created: now, updated: now }
  put(c, log(c.id, 'התיק נפתח'), touch()); return c.id
}
const FIELD_NAMES: Record<keyof ClientFields, string> = { name: 'שם', phone: 'טלפון', birth: 'תאריך לידה', notes: 'הערות', alerts: 'חשוב לדעת' }
export const editClient = (id: string, f: ClientFields) => {
  const c = client(id)!, changed = (Object.keys(FIELD_NAMES) as (keyof ClientFields)[]).filter(k => c[k] !== f[k])
  if (changed.length) put({ ...c, ...f, updated: Date.now() }, log(id, 'עודכנו פרטים: ' + changed.map(k => FIELD_NAMES[k]).join(', ')), touch())
}
export const archive = (id: string, archived: boolean) => put({ ...client(id)!, archived, updated: Date.now() }, log(id, archived ? 'הועבר לארכיון' : 'הוחזר מהארכיון'), touch())
export const viewed = (id: string) => {
  const act = 'התיק נפתח לצפייה', last = logs(id).find(l => l.act === act)
  if (!last || Date.now() - last.at > 600_000) put(log(id, act))
}
export const exported = (id: string, what: string) => put(log(id, what))
/** Removes the file from the live data and from every copy kept on this device. */
export const deleteClient = async (id: string) => {
  await flush()
  const ids = new Set([...recs.values()].filter(r => r.id === id || ('clientId' in r && r.clientId === id)).map(r => r.id))
  const snaps = (await idb.all<idb.Snapshot>('snapshots')).map(s => ({ ...s, clients: s.rows.some(r => r.id === id) ? s.clients - 1 : s.clients, rows: s.rows.filter(r => !ids.has(r.id)) }))
  // Entries that existed only in an older copy are matched by opening it.
  for (const s of snaps) {
    const keep = await Promise.all(s.rows.map(async r => { const v = await open<Rec>(key!, r, r.id); return !('clientId' in v && v.clientId === id) }))
    s.rows = s.rows.filter((_, i) => keep[i])
  }
  await idb.tx(['records', 'snapshots'], s => { ids.forEach(i => s('records').delete(i)); snaps.forEach(x => s('snapshots').put(x)) })
  ids.forEach(i => { recs.delete(i); waiting.delete(i) })
  put(touch())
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
  await flush()
  await idb.tx(['records'], s => { s('records').delete(id) })
  recs.delete(id); put(log(a.clientId, 'טיוטת אבחון נמחקה'), touch())
}

// ---- settings
export const editSettings = (p: Partial<Pick<Settings, 'therapist' | 'lockMinutes'>>) => put({ ...settings(), ...p })

// ---- copies on this device
const KEEP_DAILY = 7, KEEP_BEFORE = 3
const snapshot = async (reason: idb.Snapshot['reason']) => {
  await flush()
  const rows = await idb.all<idb.Row>('records'), at = Date.now()
  const s: idb.Snapshot = { id: reason === 'daily' ? 'daily-' + today() : 'before-' + at, at, reason, clients: clients().length, rows }
  const old = (await copies()).filter(x => x.reason === reason && x.id !== s.id).slice((reason === 'daily' ? KEEP_DAILY : KEEP_BEFORE) - 1)
  await idb.tx(['snapshots'], st => { st('snapshots').put(s); old.forEach(o => st('snapshots').delete(o.id)) })
}
export const copies = async () => (await idb.all<idb.Snapshot>('snapshots')).sort((a, b) => b.at - a.at)
/** One copy a day, refreshed while there are changes. Yesterday's copy is never touched. */
export const autoSnapshot = async (opening = false) => {
  if (!key || (!unsnapped && !(opening && !(await idb.get('snapshots', 'daily-' + today()))))) return
  unsnapped = false
  try { await snapshot('daily') } catch (e) { unsnapped = true; throw e }
}
const replaceAll = async (list: Rec[]) => {
  await snapshot('before')
  const k = key!, s: Settings = { ...settings(), lastChange: Date.now() }, all: Rec[] = [...list.filter(r => r.kind !== 'settings'), s]
  const rows = await Promise.all(all.map(async r => ({ id: r.id, ...(await seal(k, r, r.id)) })))
  await idb.tx(['records'], st => { st('records').clear(); rows.forEach(r => st('records').put(r)) })
  recs = new Map(all.map(r => [r.id, r])); unsnapped = true; set({})
}
export const restoreCopy = async (id: string) => {
  const s = await idb.get<idb.Snapshot>('snapshots', id)
  if (!s) throw new Error('missing copy')
  await replaceAll(await Promise.all(s.rows.map(r => open<Rec>(key!, r, r.id))))
}

// ---- the backup file: everything, encrypted with the recovery code
interface BackupFile { app: 'wedge'; format: 1; created: number; salt: string; iter: number; iv: string; ct: string; data: { iv: string; ct: string } }
export const makeBackup = async (): Promise<string> => {
  await flush()
  const raw = random(32), w = await wrap(raw, settings().recovery), data = await seal(await importKey(raw), [...recs.values()], 'wedge-backup')
  const f: BackupFile = { app: 'wedge', format: 1, created: Date.now(), salt: b64(w.salt), iter: w.iter, iv: b64(w.iv), ct: b64(w.ct), data: { iv: b64(data.iv), ct: b64(data.ct) } }
  return JSON.stringify(f)
}
export const backupSaved = () => put({ ...settings(), lastExport: Date.now() })
export const backupDue = () => {
  const s = settings()
  return clients().length > 0 && (s.lastChange ?? 0) > (s.lastExport ?? 0) && Date.now() - (s.lastExport ?? s.created) > 7 * DAY
}
export type ReadBackup = { ok: true; created: number; list: Rec[] } | { ok: false; why: 'file' | 'newer' | 'code' }
export const readBackup = async (text: string, recovery: string): Promise<ReadBackup> => {
  let f: BackupFile
  try { f = JSON.parse(text); if (f.app !== 'wedge' || !f.data?.ct || !(f.iter > 0 && f.iter <= 5_000_000)) throw 0 } catch { return { ok: false, why: 'file' } }
  if (f.format !== 1) return { ok: false, why: 'newer' }
  let raw: Bytes
  try { raw = await unwrap({ salt: unb64(f.salt), iter: f.iter, iv: unb64(f.iv), ct: unb64(f.ct) }, cleanRecovery(recovery)) } catch { return { ok: false, why: 'code' } }
  try { return { ok: true, created: f.created, list: await open<Rec[]>(await importKey(raw), { iv: unb64(f.data.iv), ct: unb64(f.data.ct) }, 'wedge-backup') } } catch { return { ok: false, why: 'file' } }
}
export const restoreFile = (list: Rec[]) => replaceAll(list)
/** A new device: the file's data and recovery code, with a personal code chosen here. */
export const startFromFile = (list: Rec[], code: string) => start(code, list, { ...(list.find(r => r.kind === 'settings') as Settings) })
/** Only for tests: forget everything in memory, as closing the app does. */
export const simulateClose = async () => { while (pumping) await pumping; key = null; recs = new Map(); waiting.clear(); idb.forgetConnection(); set({ phase: 'loading' }) }
