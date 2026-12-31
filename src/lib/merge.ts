// Joins what two devices did to the same client file. `base` is the file as both devices last knew it.
import type { Assessment, Photo, PlanRow, Rec, Treatment } from './types'
import { BY } from './schema'

const stable = (v: unknown): unknown => Array.isArray(v) ? v.map(stable) : v && typeof v === 'object'
  ? Object.fromEntries(Object.entries(v).filter(e => e[1] !== undefined).sort((a, b) => a[0] < b[0] ? -1 : 1).map(([k, x]) => [k, stable(x)])) : v
export const same = (a: unknown, b: unknown) => a === b || JSON.stringify(stable(a)) === JSON.stringify(stable(b))
export const sameFile = (a: Rec[], b: Rec[]) => { const m = new Map(b.map(r => [r.id, r])); return a.length === b.length && a.every(r => same(r, m.get(r.id))) }

type Obj = Record<string, unknown>
const both = (older: string, newer: string) => older.includes(newer) ? older : newer.includes(older) ? newer : `${older}\n${newer}`
/** Field by field: a change on one side wins over no change. When both changed a field, free text is kept from both and the rest from the newer one. */
const fields = (b: Obj | undefined, l: Obj, r: Obj, localNewer: boolean, isText: (k: string) => boolean): Obj => {
  const out: Obj = {}
  for (const k of new Set([...Object.keys(l), ...Object.keys(r)])) {
    const x = l[k], y = r[k]
    const v = same(x, y) ? x : b && same(x, b[k]) ? y : b && same(y, b[k]) ? x
      : isText(k) && typeof x === 'string' && typeof y === 'string' ? (localNewer ? both(y, x) : both(x, y)) : localNewer ? x : y
    if (v !== undefined) out[k] = v
  }
  return out
}
const answers = (a: Pick<Assessment, 'v' | 'plan'>) => ({ v: Object.fromEntries(Object.entries(a.v).filter(([k, x]) => k !== 'date' && x.length)), plan: a.plan.filter(r => r.a || r.b || r.c) })
/** The same new id on every device that meets the same two versions. */
const twin = (id: string, at: number) => id.slice(0, 24) + at.toString(16).padStart(12, '0')

const draft = (b: Assessment | undefined, l: Assessment, r: Assessment): Assessment => {
  const newer = l.updated >= r.updated, m = fields(b as unknown as Obj, l as unknown as Obj, r as unknown as Obj, newer, () => false) as unknown as Assessment
  m.v = fields(b?.v, l.v, r.v, newer, k => !!BY[k]?.l) as Assessment['v']
  if (b && l.plan.length === r.plan.length && b.plan.length === l.plan.length) m.plan = l.plan.map((x, i) => fields(b.plan[i] as Obj, x as Obj, r.plan[i] as Obj, newer, () => true) as PlanRow)
  m.updated = Math.max(l.updated, r.updated)
  // A signature, and the approval of the health answers, belong to what was on that screen.
  const from = [l, r].filter(x => same({ v: x.v, plan: x.plan }, { v: m.v, plan: m.plan }))
  m.sig = from.find(x => x.sig.length)?.sig ?? []
  if (m.prefilledFrom) m.confirmed = from.some(x => x.confirmed)
  return m
}

export const merge = (base: Rec[] | undefined, local: Rec[], remote: Rec[]): { list: Rec[]; joined: boolean } => {
  const B = new Map(base?.map(r => [r.id, r])), L = new Map(local.map(r => [r.id, r])), R = new Map(remote.map(r => [r.id, r])), out = new Map<string, Rec>()
  let joined = false
  // A treatment and its pictures stand together: if one device deleted it and the other added to it, it stays.
  const group = (r: Rec) => (r.kind === 'photo' && r.treatmentId) || r.id
  const touched = (side: Map<string, Rec>) => new Set([...side.values()].filter(r => !same(r, B.get(r.id))).map(group))
  const byL = touched(L), byR = touched(R)
  const assessment = (b: Assessment | undefined, l: Assessment, r: Assessment) => {
    if (l.status === 'draft' && r.status === 'draft') { out.set(l.id, draft(b, l, r)); return }
    if (l.status === 'signed' && r.status === 'signed') {
      const [first, second] = l.signedAt! <= r.signedAt! ? [l, r] : [r, l], id = twin(l.id, second.signedAt!)
      out.set(l.id, first); out.set(id, { ...second, id }); return
    }
    const [signed, open] = l.status === 'signed' ? [l, r] : [r, l]
    out.set(l.id, signed)
    // Answers written elsewhere after the signing are not lost: they wait as a correction.
    if (b?.status !== 'signed' && !same(answers(open), answers(b ?? signed)) && !same(answers(open), answers(signed))) {
      const id = twin(open.id, open.updated), { prefilledFrom: _p, confirmed: _c, ...rest } = open
      out.set(id, { ...rest, id, replaces: signed.id, sig: [] })
    }
  }
  for (const id of new Set([...L.keys(), ...R.keys()])) {
    const b = B.get(id), l = L.get(id), r = R.get(id)
    if (l && r) {
      if (same(l, r)) out.set(id, l)
      else if (l.kind === 'assessment' && r.kind === 'assessment' && l.status !== r.status) { if (!(b && (same(b, l) || same(b, r)))) joined = true; assessment(b as Assessment | undefined, l, r) }
      else if (b && same(l, b)) out.set(id, r)
      else if (b && same(r, b)) out.set(id, l)
      else {
        joined = true
        if (l.kind === 'assessment' && r.kind === 'assessment') assessment(b as Assessment | undefined, l, r)
        else if ((l.kind === 'client' || l.kind === 'treatment') && r.kind === l.kind) {
          const m = fields(b as unknown as Obj, l as unknown as Obj, r as unknown as Obj, l.updated >= (r as Treatment).updated, k => k === 'notes' || k === 'alerts' || k === 'text') as unknown as Treatment
          out.set(id, { ...m, updated: Math.max(l.updated, (r as Treatment).updated) })
        } else out.set(id, l)
      }
    } else {
      const have = (l ?? r)!, [other, changed] = l ? [R, byL] : [L, byR]
      // Only one side has it: new there, or deleted on the other side and untouched here.
      if (!b || have.kind === 'client' || !same(have, b) || (!other.has(group(have)) && changed.has(group(have)))) out.set(id, have)
    }
  }
  return { list: [...out.values()], joined }
}
export const picturesOf = (list: Rec[]) => list.filter((r): r is Photo => r.kind === 'photo').map(p => p.id)
