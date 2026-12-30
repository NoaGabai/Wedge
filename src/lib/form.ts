import { BY, FIELDS, PLAN_COLUMNS, STEPS, YN, isHealth, type Field } from './schema'
import type { Assessment, Line, PlanRow } from './types'
import { nice, today } from './dates'

type Filled = Pick<Assessment, 'v' | 'plan'>
export const val = (a: Filled, f: Field) => { const v = a.v[f.k]; return Array.isArray(v) ? v.join(', ') : (v ?? '').trim() }
export const isMinor = (a: Filled) => { const n = parseInt(String(a.v.age ?? ''), 10); return n >= 0 && n < 18 }
export const visible = (a: Filled, f: Field): boolean =>
  f.box ? isMinor(a) : !f.p || (visible(a, BY[f.p]) && (f.v === '*' ? !!val(a, BY[f.p]) : a.v[f.p] === f.v))
export const planRows = (a: Filled) => a.plan.filter(r => r.a?.trim() || r.b?.trim() || r.c?.trim())
const bare = (t: string) => t.replace(/[?:]$/, '')
export const label = (f: Field) => (f.p ? bare(BY[f.p].t) + ', ' : '') + bare(f.s ?? f.t)
const shown = (a: Filled, f: Field) => { const v = val(a, f); return f.type && v ? nice(v) : v }

/** Health questions answered "yes", shown before a treatment is chosen. */
export const flags = (a: Filled) => FIELDS.filter(f => f.i < 2 && f.o === YN && f.k !== 'diab_ok' && visible(a, f) && a.v[f.k] === 'כן').map(f => {
  const more = FIELDS.filter(m => m.p === f.k && visible(a, m) && val(a, m)).map(m => `${bare(m.t)}: ${val(a, m)}`).join(', ')
  return bare(f.t).replace(/^האם /, '') + (more ? ` (${more})` : '')
})

export interface Missing { step: number; id: string; t: string }
export const missing = (a: Filled): Missing[] => {
  const out: Missing[] = FIELDS.filter(f => visible(a, f) && !val(a, f) &&
    (['therapist', 'client', 'age', 'parent', 'goal', 'type'].includes(f.k) || f.o === YN || (f.p && f.i < 2)))
    .map(f => ({ step: f.i, id: 'q_' + f.k, t: label(f) }))
  if (!planRows(a).length) out.push({ step: 3, id: 'p_0_a', t: 'תכנית עבודה' })
  a.plan.forEach((r, i) => {
    if ((r.a || r.b || r.c) && !(r.a && r.b)) out.push({ step: 3, id: `p_${i}_${r.a ? 'b' : 'a'}`, t: `שלב ${i + 1} בתכנית: חסר ${r.a ? 'שם תכשיר' : 'פירוט פעולה'}` })
  })
  return out
}

/** A step counts as finished when it has answers and nothing expected is empty. */
export const stepDone = (a: Filled, step: number) => step < 4 && !missing(a).some(m => m.step === step) &&
  FIELDS.some(f => f.i === step && !['therapist', 'client', 'age', 'date'].includes(f.k) && visible(a, f) && val(a, f))

/** The whole form as printed lines. The signed file keeps this list, so later changes to the questions never alter it. */
export const buildDoc = (a: Filled, note?: string): Line[] => {
  const out: Line[] = []
  for (const [, qs] of STEPS) for (const q of qs) {
    if (q.h) out.push({ h: q.h })
    else if (q.plan) {
      out.push({ h: 'תכנית עבודה' })
      out.push({ table: [PLAN_COLUMNS.map(c => c[1]), ...planRows(a).map((r: PlanRow, i) => [`${i + 1}. ${r.a || '____'}`, r.b || '____', r.c || '____'])] })
    } else if (q.k && !q.p) {
      const f = q as Field
      if (!visible(a, f)) continue
      const parts = [f.k === 'date' ? shown(a, f) || nice(today()) : shown(a, f)]
      for (const m of FIELDS) if (m.p === f.k && visible(a, m) && (val(a, m) || f.i < 2)) parts.push(`${bare(m.t)}: ${val(a, m) || '____'}`)
      out.push({ t: f.s ?? f.t, v: parts.filter(Boolean).join(' | ') })
    }
  }
  if (note) out.push({ t: 'הערה לתשובות הבריאות', v: note })
  return out
}

export interface Change { step: number; t: string; before: string; after: string }
export const compare = (before: Filled, after: Filled): Change[] => {
  const seen = (a: Filled, f: Field) => visible(a, f) ? shown(a, f) : ''
  const out = FIELDS.filter(f => !['therapist', 'client', 'date', 'nxt'].includes(f.k))
    .map(f => ({ step: f.i, t: label(f), before: seen(before, f), after: seen(after, f) }))
    .filter(c => c.before !== c.after)
  const plan = (a: Filled) => planRows(a).map((r, i) => `${i + 1}. ${[r.a, r.b, r.c].filter(Boolean).join(', ')}`).join('\n')
  if (plan(before) !== plan(after)) out.push({ step: 3, t: 'תכנית עבודה', before: plan(before), after: plan(after) })
  return out
}
export const healthOf = (a: Filled) => Object.fromEntries(FIELDS.filter(f => isHealth(f) && val(a, f)).map(f => [f.k, a.v[f.k]]))
