import 'fake-indexeddb/auto'
import { IDBFactory } from 'fake-indexeddb'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
// @ts-expect-error plain JavaScript, shared with the browser tests
import { fakeDrive } from './fake-drive.mjs'

// Two devices, each with its own memory and storage, and one invented Drive between them. Fictional people only.
type St = typeof import('../src/lib/store')
type Dr = typeof import('../src/lib/drive')
interface Device { st: St; dr: Dr; disk: IDBFactory; code: string }
let g: ReturnType<typeof fakeDrive>, online: boolean, devices: Device[]
const dana = { name: 'דנה לדוגמה', phone: '050-000-0001', birth: '1990-05-01', notes: '', alerts: 'אספירין' }
const shot = (n: number) => ({ bytes: new Uint8Array(5000).fill(n), w: 4, h: 3 })
// Turning a code into a key is slow on purpose. These tests are about syncing, so they use fewer rounds.
const derive = crypto.subtle.deriveKey.bind(crypto.subtle)
beforeEach(() => {
  vi.spyOn(crypto.subtle, 'deriveKey').mockImplementation(((a: Pbkdf2Params, ...rest: [CryptoKey, AesKeyGenParams, boolean, KeyUsage[]]) => derive({ ...a, iterations: 1000 }, ...rest)) as never)
  g = fakeDrive(); online = true; devices = []
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  vi.stubGlobal('fetch', async (url: string, o: RequestInit) => {
    if (!online) throw new TypeError('offline')
    const body = o.body ? new Uint8Array(await new Response(o.body).arrayBuffer()) : undefined
    if (o.signal?.aborted) throw new DOMException('', 'AbortError')
    const r = await g.handle(o.method ?? 'GET', url, o.headers, body); return new Response(r.status === 204 ? null : r.body, { status: r.status })
  })
})
afterEach(async () => { for (const d of devices) await d.st.simulateClose(); vi.unstubAllGlobals(); vi.restoreAllMocks() })
const blank = async (code = 'abc123'): Promise<Device> => {
  vi.resetModules(); const disk = new IDBFactory(); globalThis.indexedDB = disk
  const d = { st: await import('../src/lib/store'), dr: await import('../src/lib/drive'), disk, code }
  await d.st.boot(); devices.push(d); return d
}
const login = (d: Device, user = 'may') => d.dr.setToken({ value: g.login(user), until: Date.now() + 3.6e6 })
const fresh = async (code?: string) => { const d = await blank(code); await d.st.setup(d.code, 'מטפלת לדוגמה', d.st.newRecovery()); return d }
/** Syncs until nothing is waiting, in turn, so both end up equal. */
const settle = async (...list: Device[]) => { for (let i = 0; i < 2; i++) for (const d of list) { await d.st.flush(); await d.st.driveSync(); expect(d.st.driveStatus()).toMatchObject({ phase: 'ok', waiting: 0 }) } }
const pair = async () => {
  const a = await fresh(); login(a); expect(await a.st.driveConnect()).toEqual({ ok: true })
  const cid = a.st.addClient(dana); await settle(a)
  const b = await blank('phone22'); login(b); expect(await b.st.startFromDrive(a.st.settings().recovery.toLowerCase(), b.code)).toEqual({ ok: true }); await settle(b)
  return { a, b, cid }
}
const restart = async (d: Device) => { await d.st.flush(); await d.st.simulateClose(); globalThis.indexedDB = d.disk; await d.st.boot(); expect(await d.st.unlock(d.code)).toBe(true) }
const whole = (d: Device, cid: string) => ({ c: d.st.client(cid), a: d.st.assessments(cid), t: d.st.treatments(cid), l: d.st.logs(cid).map(l => l.id).sort() })
const sign = async (d: Device, id: string) => { d.st.editDraft(id, { sig: [[[0, 0], [.5, .1]]], confirmed: true }); await d.st.sign(id) }

test('a new device opens everything with the Google account and the recovery code', async () => {
  const { a, b, cid } = await pair()
  expect(b.st.client(cid)).toEqual(a.st.client(cid)); expect(b.st.settings().therapist).toBe('מטפלת לדוגמה'); expect(b.st.settings().recovery).toBe(a.st.settings().recovery)
  await restart(b); expect(b.st.client(cid)?.name).toBe(dana.name); expect(b.st.driveStatus().waiting).toBe(0)
})
test('Drive holds nothing readable, also not in file names', async () => {
  const { a, cid } = await pair(), t = a.st.addTreatment(cid); await a.st.addPhoto({ clientId: cid, treatmentId: t, role: 'start' }, shot(7)); await settle(a)
  const all = [...g.files.values()].map((f: any) => JSON.stringify([f.name, f.appProperties, f.description]) + f.revs.map((r: any) => new TextDecoder().decode(r.bytes)).join('')).join('')
  for (const s of ['דנה', 'אספירין', '050-000', 'מטפלת', a.st.settings().recovery]) expect(all).not.toContain(s)
  expect(new Set(g.of('photo')[0].revs[0].bytes.slice(0, 200)).size).toBeGreaterThan(20)
})
test('wrong recovery code, empty Drive, and another Google account are refused', async () => {
  await pair(); const c = await blank(); login(c); expect(await c.st.startFromDrive('AAAA-AAAA', 'abc123')).toEqual({ ok: false, why: 'code' }); expect(c.st.getState().phase).toBe('new')
  login(c, 'someone'); expect(await c.st.startFromDrive('AAAA-AAAA', 'abc123')).toEqual({ ok: false, why: 'empty' }); expect(g.of('key')).toHaveLength(1)
  const a = devices[0]; login(a, 'someone'); expect(await a.st.driveConnect()).toEqual({ ok: false, why: 'account' }); expect(a.dr.getToken()).toBeUndefined(); expect([...g.files.values()].every((f: any) => f.user === 'may')).toBe(true)
})
test('changes made on both devices at once are all kept', async () => {
  const { a, b, cid } = await pair()
  a.st.editClient(cid, { ...dana, phone: '1' }); b.st.editClient(cid, { ...dana, notes: 'בוקר' }); const t = b.st.addTreatment(cid), x = a.st.startAssessment(cid)
  await settle(a, b, a); expect(a.st.client(cid)).toMatchObject({ phone: '1', notes: 'בוקר' }); expect(whole(a, cid)).toEqual(whole(b, cid)); expect(b.st.assessment(x)).toBeTruthy(); expect(a.st.treatment(t)).toBeTruthy()
})
test('the same warning written on both devices keeps both texts', async () => {
  const { a, b, cid } = await pair(); a.st.editClient(cid, { ...dana, alerts: 'אספירין, לטקס' }); b.st.editClient(cid, { ...dana, alerts: 'אספירין, ניקל' }); await settle(a, b, a)
  expect(a.st.client(cid)!.alerts).toContain('לטקס'); expect(a.st.client(cid)!.alerts).toContain('ניקל'); expect(whole(a, cid)).toEqual(whole(b, cid))
})
test('an upload that lands on top of an unseen one does not erase it', async () => {
  const { a, b, cid } = await pair(); a.st.editClient(cid, { ...dana, phone: '1' }); b.st.editClient(cid, { ...dana, birth: '1991-01-01' })
  let once = false; g.hook = async () => { if (!once) { once = true; await b.st.flush(); await b.st.driveSync() } } // the other device uploads after this one looked
  await a.st.flush(); await a.st.driveSync(); g.hook = null; await settle(a, b, a)
  expect(once).toBe(true); for (const d of [a, b]) expect(d.st.client(cid)).toMatchObject({ phone: '1', birth: '1991-01-01' })
})
test('one assessment filled on both devices: answers join, and the signature is asked again', async () => {
  const { a, b, cid } = await pair(), id = a.st.startAssessment(cid); await settle(a, b)
  a.st.editDraft(id, { v: { ...a.st.assessment(id)!.v, allergy: 'כן' } }); a.st.editDraft(id, { sig: [[[0, 0]]] }); b.st.editDraft(id, { v: { ...b.st.assessment(id)!.v, comed: 'יש' } })
  await settle(a, b, a); expect(b.st.assessment(id)!.v).toMatchObject({ allergy: 'כן', comed: 'יש' }); expect(a.st.assessment(id)!.sig).toEqual([]); expect(whole(a, cid)).toEqual(whole(b, cid))
})
test('a signed assessment is never changed by the other device', async () => {
  const { a, b, cid } = await pair(), id = a.st.startAssessment(cid); await settle(a, b)
  b.st.editDraft(id, { v: { ...b.st.assessment(id)!.v, comed: 'יש' } }); await sign(a, id); const was = structuredClone(a.st.assessment(id))
  await settle(b, a, b); for (const d of [a, b]) { expect(d.st.assessment(id)).toEqual(was); expect(d.st.assessments(cid).find(x => x.replaces === id)?.v.comed).toBe('יש') }
})
test('signed on both devices: both documents stay', async () => {
  const { a, b, cid } = await pair(), id = a.st.startAssessment(cid); await settle(a, b)
  a.st.editDraft(id, { v: { ...a.st.assessment(id)!.v, comed: 'יש' } }); await sign(a, id); await new Promise(r => setTimeout(r, 5)); await sign(b, id); await settle(a, b, a)
  for (const d of [a, b]) expect(d.st.assessments(cid).filter(x => x.status === 'signed')).toHaveLength(2); expect(whole(a, cid)).toEqual(whole(b, cid))
})
test('saves wait on the device while offline or after the connection expired', async () => {
  const { a, b, cid } = await pair(); online = false; a.st.editClient(cid, { ...dana, phone: '1' }); await a.st.flush(); await a.st.driveSync(); expect(a.st.driveStatus()).toMatchObject({ phase: 'offline', waiting: 1 })
  online = true; g.tokens.clear(); await a.st.driveSync(); expect(a.st.driveStatus()).toMatchObject({ phase: 'reconnect', waiting: 1 })
  await restart(a); await a.st.driveSync(); expect(a.st.driveStatus()).toMatchObject({ phase: 'reconnect', waiting: 1 }); expect(a.st.client(cid)!.phone).toBe('1')
  login(a); expect(await a.st.driveConnect()).toEqual({ ok: true }); login(b); await settle(a, b); expect(b.st.client(cid)!.phone).toBe('1')
})
test('locking right after a save still sends it', async () => {
  const { a, b, cid } = await pair(); a.st.editClient(cid, { ...dana, phone: '1' }); await a.st.lock(); expect(a.st.getState().phase).toBe('locked'); expect(a.st.clients()).toEqual([])
  await settle(b); expect(b.st.client(cid)!.phone).toBe('1'); globalThis.indexedDB = a.disk; expect(await a.st.unlock(a.code)).toBe(true); await settle(a); expect(a.st.driveStatus().waiting).toBe(0)
})
test('pictures arrive on the other device, and a removed one leaves Drive', async () => {
  const { a, b, cid } = await pair(), t = a.st.addTreatment(cid); await a.st.addPhoto({ clientId: cid, treatmentId: t, role: 'start' }, shot(7)); await a.st.addPhoto({ clientId: cid, treatmentId: t, role: 'end' }, shot(8)); await settle(a, b)
  expect(await b.st.missingPictures()).toBe(0); const [one, two] = b.st.treatmentPhotos(t); expect((await b.st.readPhoto(one.id))![0]).toBe(7)
  await b.st.deletePhoto(two.id); await settle(b, a); expect(a.st.treatmentPhotos(t)).toHaveLength(1); expect(g.of('photo')).toHaveLength(1)
  expect(await (await b.st.makeBackup()).text()).toContain(one.id)
})
test('a treatment deleted on one device stays when the other added a picture to it', async () => {
  const { a, b, cid } = await pair(), t = a.st.addTreatment(cid); await a.st.addPhoto({ clientId: cid, treatmentId: t, role: 'start' }, shot(7)); await settle(a, b)
  await a.st.deleteTreatment(t); await b.st.addPhoto({ clientId: cid, treatmentId: t, role: 'end' }, shot(8)); await settle(a, b, a)
  for (const d of [a, b]) { expect(d.st.treatmentPhotos(t)).toHaveLength(2); expect((await d.st.readPhoto(d.st.treatmentPhotos(t)[0].id))![0]).toBe(7) }; expect(g.of('photo')).toHaveLength(2)
})
test('a picture deleted on one device stays deleted when the other edits the text', async () => {
  const { a, b, cid } = await pair(), t = a.st.addTreatment(cid); await a.st.addPhoto({ clientId: cid, treatmentId: t, role: 'start' }, shot(7)); await settle(a, b)
  await a.st.deletePhoto(a.st.treatmentPhotos(t)[0].id); b.st.editTreatment(t, { text: 'פילינג' }); await settle(a, b, a); for (const d of [a, b]) { expect(d.st.treatmentPhotos(t)).toHaveLength(0); expect(d.st.treatment(t)!.text).toBe('פילינג') }
})
test('deleting a client clears Drive and the other device with its copies', async () => {
  const { a, b, cid } = await pair(), keep = a.st.addClient({ ...dana, name: 'רון' }), t = a.st.addTreatment(cid); await a.st.addPhoto({ clientId: cid, treatmentId: t, role: 'start' }, shot(7)); await settle(a, b); await b.st.snapshot('before')
  online = false; b.st.editClient(cid, { ...dana, phone: '9' }); await a.st.deleteClient(cid); await a.st.driveSync(); expect(a.st.driveStatus().waiting).toBe(1); await restart(a); await a.st.driveSync(); expect(a.st.driveStatus().waiting).toBe(1)
  online = true; await settle(a); expect(g.of('client').map((f: any) => f.appProperties.i)).toEqual([keep]); expect(g.of('photo')).toHaveLength(0)
  await settle(b, a); for (const d of [a, b]) expect(d.st.clients().map(c => c.id)).toEqual([keep])
  await b.st.restoreCopy((await b.st.copies()).find(c => c.reason === 'before')!.id); await settle(b); expect(b.st.clients().map(c => c.id)).toEqual([keep])
})
test('restoring an older copy brings its content back everywhere and deletes nothing in Drive', async () => {
  const { a, b, cid } = await pair(); await a.st.snapshot('before'); a.st.editClient(cid, { ...dana, name: 'טעות' }); const later = a.st.addClient({ ...dana, name: 'רון' }), id = a.st.startAssessment(cid); await sign(a, id); await settle(a, b)
  await a.st.restoreCopy((await a.st.copies()).filter(c => c.reason === 'before').at(-1)!.id); await settle(a, b, a)
  for (const d of [a, b]) { expect(d.st.client(cid)!.name).toBe(dana.name); expect(d.st.client(later)).toBeTruthy(); expect(d.st.assessment(id)?.status).toBe('signed') }
})
test('a backup file brings back a client that was deleted everywhere', async () => {
  const { a, b, cid } = await pair(), file = await a.st.makeBackup(); await a.st.deleteClient(cid); await settle(a, b); const r = await a.st.readBackup(file, a.st.settings().recovery); if (!r.ok) throw 0
  await a.st.restoreFile(r.backup); await settle(a, b, a); for (const d of [a, b]) expect(d.st.client(cid)?.name).toBe(dana.name)
})
test('two devices that already have data join, and share one recovery code', async () => {
  const { a } = await pair(), c = await fresh('third33'), old = c.st.settings().recovery, ron = c.st.addClient({ ...dana, name: 'רון' }); await c.st.flush(); login(c)
  expect(await c.st.driveConnect()).toEqual({ ok: false, why: 'code' }); expect(await c.st.driveConnect(a.st.settings().recovery)).toEqual({ ok: true }); await settle(c, a); expect(a.st.client(ron)).toBeTruthy(); expect(c.st.clients()).toHaveLength(2)
  await c.st.lock(); globalThis.indexedDB = c.disk; expect(await c.st.unlockWithRecovery(old, 'newcode')).toBe(false); expect(await c.st.unlockWithRecovery(a.st.settings().recovery, 'newcode')).toBe(true); expect(c.st.clients()).toHaveLength(2)
})
test('files removed by hand from Drive are uploaded again, and nothing here is lost', async () => {
  const { a, b, cid } = await pair(); g.of('folder').concat([...g.files.values()].filter((f: any) => f.mimeType.includes('folder'))).forEach((f: any) => { f.trashed = true }); await settle(a, b)
  expect(b.st.client(cid)).toBeTruthy(); const c = await blank('third33'); login(c); expect(await c.st.startFromDrive(a.st.settings().recovery, c.code)).toEqual({ ok: true }); await settle(c); expect(c.st.client(cid)).toBeTruthy()
})
test('a damaged file does not stop the rest, and the device that has the client repairs it', async () => {
  const { a, b, cid } = await pair(), two = a.st.addClient({ ...dana, name: 'רון' }); await settle(a); const f = g.of('client').find((x: any) => x.appProperties.i === cid); f.revs.push({ id: 'bad', bytes: new Uint8Array(50) })
  const c = await blank('third33'); login(c); await c.st.startFromDrive(a.st.settings().recovery, c.code); await vi.waitFor(() => expect(c.st.driveStatus()).toMatchObject({ phase: 'problem', problem: 'broken' })); expect(c.st.clients().map(x => x.id)).toEqual([two])
  await settle(b, c); expect(c.st.client(cid)).toBeTruthy()
})
test('a full Drive is reported, and saves stay here', async () => {
  const { a, cid } = await pair(); g.fail = (m: string) => m === 'PATCH' && { status: 403, reason: 'storageQuotaExceeded' }; a.st.editClient(cid, { ...dana, phone: '1' }); await a.st.flush(); await a.st.driveSync(); expect(a.st.driveStatus()).toMatchObject({ phase: 'problem', problem: 'full', waiting: 1 })
  g.fail = null; await settle(a)
})
test('stopping the sync keeps the files here and in Drive', async () => {
  const { a, cid } = await pair(); await a.st.driveOff(); expect(a.st.driveStatus().phase).toBe('off'); const n = g.log.length; a.st.editClient(cid, { ...dana, phone: '1' }); await a.st.flush(); await a.st.driveSync(); expect(g.log.length).toBe(n); expect(g.of('client')).toHaveLength(1); await restart(a); expect(a.st.client(cid)!.phone).toBe('1')
  login(a); expect(await a.st.driveConnect()).toEqual({ ok: true }); await settle(a); expect(g.of('client')).toHaveLength(1)
})
test('long lists come in pages', async () => { const { a, b } = await pair(); g.page = 2; for (let i = 0; i < 4; i++) a.st.addClient({ ...dana, name: 'א' + i }); await settle(a, b); expect(b.st.clients()).toHaveLength(5) })
test('data saved before this feature opens in the new version', async () => {
  const a = await fresh(), cid = a.st.addClient(dana); await a.st.flush(); await a.st.simulateClose()
  // The previous version's database: four stores, version 2.
  const read = (s: string) => new Promise<any[]>((ok, no) => { const r = a.disk.open('wedge'); r.onerror = () => no(r.error); r.onsuccess = () => { const q = r.result.transaction(s).objectStore(s).getAll(); q.onsuccess = () => { r.result.close(); ok(q.result) } } })
  const stores = ['meta', 'records', 'snapshots', 'photos'], data = await Promise.all(stores.map(read)); a.disk = new IDBFactory()
  await new Promise<void>((ok, no) => { const r = a.disk.open('wedge', 2); r.onerror = () => no(r.error); r.onupgradeneeded = () => stores.forEach(s => r.result.createObjectStore(s, { keyPath: 'id' })); r.onsuccess = () => { const t = r.result.transaction(stores, 'readwrite'); stores.forEach((s, i) => data[i].forEach(x => t.objectStore(s).put(x))); t.oncomplete = () => { r.result.close(); ok() } } })
  await restart(a); expect(a.st.client(cid)?.name).toBe(dana.name); login(a); expect(await a.st.driveConnect()).toEqual({ ok: true }); await settle(a); expect(g.of('client')).toHaveLength(1)
})
