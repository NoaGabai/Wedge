import 'fake-indexeddb/auto'
import { IDBFactory } from 'fake-indexeddb'
import { beforeEach, expect, test, vi } from 'vitest'
vi.mock('../src/lib/crypto', async orig => orig())
import * as st from '../src/lib/store'
import * as idb from '../src/lib/idb'
import { compare } from '../src/lib/form'

// Fictional people only.
const dana = { name: 'דנה לדוגמה', phone: '050-000-0001', birth: '1990-05-01', notes: '', alerts: 'אלרגיה לאספירין' }
let code = 'abc123', rec = ''
beforeEach(async () => {
  await st.simulateClose(); globalThis.indexedDB = new IDBFactory()
  await st.boot(); expect(st.getState().phase).toBe('new')
  rec = st.newRecovery(); await st.setup(code, 'מטפלת לדוגמה', rec)
})
const signed = async (cid: string, v = {}) => {
  const id = st.startAssessment(cid), a = st.assessment(id)!
  st.editDraft(id, { v: { ...a.v, ...v }, confirmed: true }); st.editDraft(id, { sig: [[[0, 0], [.5, .1]]] })
  await st.sign(id); return id
}
const reopen = async () => { await st.flush(); await st.simulateClose(); await st.boot(); expect(await st.unlock(code)).toBe(true) }

test('data survives closing, and nothing readable is stored', async () => {
  const id = st.addClient(dana); await st.flush()
  const raw = await idb.all<idb.Row>('records')
  expect(raw.map(r => new TextDecoder().decode(r.ct)).join('')).not.toContain('דנה')
  await st.simulateClose(); await st.boot()
  expect(await st.unlock('wrong!')).toBe(false); expect(st.getState().phase).toBe('locked')
  expect(await st.unlock(code)).toBe(true); expect(st.client(id)?.name).toBe(dana.name)
})
test('search by name and phone in any spelling', () => {
  const id = st.addClient(dana); st.addClient({ ...dana, name: 'רון בדיקה', phone: '0520000002' })
  for (const q of ['דנה', 'לדוגמה דנה', '0500000001', '050 000', '+972500000001']) expect(st.search(q, false).map(c => c.id)).toEqual([id])
  expect(st.search('', false)).toHaveLength(2)
  expect(st.samePhone('0500000001')?.id).toBe(id)
})
test('a signed assessment is frozen, a correction is a new version', async () => {
  const cid = st.addClient(dana), id = await signed(cid, { allergy: 'כן', allergy_x: 'בושם' }), before = structuredClone(st.assessment(id))
  expect(() => st.editDraft(id, { v: {} })).toThrow(); await expect(st.deleteDraft(id)).rejects.toThrow()
  await reopen(); expect(st.assessment(id)).toEqual(before)
  const c = st.correct(id); expect(st.assessment(c)!.sig).toEqual([]); expect(st.correctedBy(st.assessment(id)!)).toBeUndefined()
  st.editDraft(c, { v: { ...st.assessment(c)!.v, allergy_x: 'ניקל' } }); st.editDraft(c, { sig: [[[0, 0]]] }); await st.sign(c)
  expect(st.correctedBy(st.assessment(id)!)?.id).toBe(c); expect(st.assessment(id)).toEqual(before)
})
test('second assessment copies health answers, needs approval, shows changes', async () => {
  const cid = st.addClient(dana), one = await signed(cid, { allergy: 'כן', allergy_x: 'בושם', comed: 'יש' })
  const id = st.startAssessment(cid), a = st.assessment(id)!
  expect(st.startAssessment(cid)).toBe(id)
  expect(a.v.allergy_x).toBe('בושם'); expect(a.v.comed).toBeUndefined()
  st.editDraft(id, { sig: [[[0, 0]]] }); await expect(st.sign(id)).rejects.toThrow()
  st.editDraft(id, { confirmed: true, v: { ...a.v, comed: 'אין' } }); expect(st.assessment(id)!.sig).toEqual([])
  const d = compare(st.assessment(one)!, st.assessment(id)!)
  expect(d).toEqual([{ step: 2, t: 'קומדונים', before: 'יש', after: 'אין' }])
})
test('forgotten code: the recovery code opens and sets a new one', async () => {
  const id = st.addClient(dana); await st.lock()
  expect(await st.unlockWithRecovery('AAAA', 'newcode')).toBe(false)
  expect(await st.unlockWithRecovery(rec.toLowerCase().replaceAll('-', ' '), 'newcode')).toBe(true)
  await st.lock(); expect(await st.unlock(code)).toBe(false); expect(await st.unlock('newcode')).toBe(true); expect(st.client(id)).toBeTruthy()
})
test('backup file moves everything to a new device', async () => {
  const cid = st.addClient(dana), aid = await signed(cid), was = structuredClone(st.assessment(aid)), file = await st.makeBackup()
  expect(file).not.toContain('דנה')
  await st.simulateClose(); globalThis.indexedDB = new IDBFactory(); await st.boot()
  expect(await st.readBackup(file, 'AAAA-AAAA')).toEqual({ ok: false, why: 'code' })
  expect(await st.readBackup('hello', rec)).toEqual({ ok: false, why: 'file' })
  expect(await st.readBackup(file.slice(0, -6) + 'AA"}}', rec)).toMatchObject({ ok: false })
  const r = await st.readBackup(file, rec); if (!r.ok) throw 0
  await st.startFromFile(r.list, 'phone22'); expect(st.assessment(aid)).toEqual(was)
  await st.lock(); expect(await st.unlock('phone22')).toBe(true); expect(st.settings().recovery).toBe(rec)
})
test('restore replaces, and can itself be undone', async () => {
  st.addClient(dana); const file = await st.makeBackup(); const later = st.addClient({ ...dana, name: 'רון', phone: '1' })
  const r = await st.readBackup(file, rec); if (!r.ok) throw 0
  await st.restoreFile(r.list); expect(st.clients()).toHaveLength(1)
  const before = (await st.copies()).find(c => c.reason === 'before')!
  await st.restoreCopy(before.id); expect(st.client(later)).toBeTruthy(); await reopen(); expect(st.clients()).toHaveLength(2)
})
test('daily copies: one a day, seven kept, yesterday untouched', async () => {
  vi.useFakeTimers({ toFake: ['Date'] })
  try {
    for (let d = 1; d <= 9; d++) { vi.setSystemTime(new Date(2027, 0, d, 10)); st.addClient({ ...dana, name: 'א' + d }); await st.autoSnapshot(); await st.autoSnapshot() }
    const c = await st.copies(); expect(c).toHaveLength(7); expect(c.map(x => x.clients)).toEqual([9, 8, 7, 6, 5, 4, 3])
  } finally { vi.useRealTimers() }
})
test('deleting a client clears every copy on the device', async () => {
  const id = st.addClient(dana), keep = st.addClient({ ...dana, name: 'רון' }), aid = st.startAssessment(id)
  await st.autoSnapshot(); await st.deleteDraft(aid); await st.deleteClient(id); await st.flush()
  const ids = [...(await idb.all<idb.Row>('records')), ...(await st.copies()).flatMap(c => c.rows)].map(r => r.id)
  expect(ids).not.toContain(id); expect(ids).not.toContain(aid)
  const snap = (await st.copies())[0]; expect(snap.clients).toBe(1)
  await st.restoreCopy(snap.id); expect(st.clients().map(c => c.id)).toEqual([keep]); expect(st.logs(id)).toEqual([])
})
test('a failed save is reported and retried', async () => {
  const spy = vi.spyOn(idb, 'tx').mockRejectedValueOnce(new Error('full'))
  vi.spyOn(console, 'error').mockImplementation(() => {})
  const id = st.addClient(dana); await vi.waitFor(() => expect(st.getState().error).toContain('נכשלה'))
  spy.mockRestore(); await st.retry(); expect(st.getState().error).toBe(''); await reopen(); expect(st.client(id)).toBeTruthy()
})
