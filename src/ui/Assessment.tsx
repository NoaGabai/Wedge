import { useEffect, useState } from 'react'
import * as st from '../lib/store'
import { STEPS, FIELDS, PLAN_COLUMNS, isHealth, type Q, type Field as F } from '../lib/schema'
import { buildDoc, compare, flags, missing, stepDone, val, visible } from '../lib/form'
import { day, nice, stamp } from '../lib/dates'
import { deliver, pdf } from '../lib/pdf'
import type { Assessment, Value } from '../lib/types'
import { Confirm, Doc, Problem, Signature, Slice, go, useBusy, useStore } from './bits'

const face = (i: number) => {const c='#8c3a4c',dot=(x: number,y: number,r=3)=>`<circle cx="${x}" cy="${y}" r="${r}" fill="#c2371f"/>`;
return `<svg viewBox="0 0 100 112" aria-hidden="true"><path d="M20 44Q14 8 50 8T80 44" fill="#4a1a27"/><path d="M20 44C20 78 34 104 50 104S80 78 80 44Q80 24 50 24T20 44" fill="#f9d3c4"/><path d="M19 42Q20 20 50 20T81 42Q66 28 50 28T19 42" fill="#fff" stroke="#d9a5a8"/>${[
[[34,48],[52,41],[66,50],[30,68],[38,78],[68,70],[62,80],[50,92]].map(p=>dot(p[0], p[1])).join(''),
'<path d="M30 38Q50 30 70 38L66 47Q58 45 55 48L54 70H46L45 48Q42 45 34 47Z" fill="#d98a5b"/><circle cx="31" cy="72" r="7" fill="#d98a5b"/><circle cx="69" cy="72" r="7" fill="#d98a5b"/><circle cx="50" cy="96" r="5" fill="#d98a5b"/>',
'<path d="M30 38Q50 30 70 38L66 47Q58 45 55 48L54 70H46L45 48Q42 45 34 47Z" fill="#eab08a"/>',
'<path d="M38 36l3 7 3-7 3 7 3-7 3 7 3-7 3 7M26 66l6 4-4 4 7 4M74 66l-6 4 4 4-7 4" fill="none" stroke="#b5654f" stroke-width="1.8"/>',''][i]}
<path d="M28 58q7 5 13 0M59 58q7 5 13 0M48 72q2 2 4 0" fill="none" stroke="${c}" stroke-width="2" stroke-linecap="round"/><path d="M42 84q8-5 16 0q-8 6-16 0" fill="#c8596b"/></svg>`}

const Question = ({ a, f, prev, set }: { a: Assessment; f: F; prev?: Assessment; set: (k: string, v: Value) => void }) => {
  const id = 'q_' + f.k, v = a.v[f.k], text = Array.isArray(v) ? v.join(', ') : v ?? ''
  if (f.box) return <div className="q"><label className="check"><input id={id} type="checkbox" checked={v === 'כן'} onChange={e => set(f.k, e.target.checked ? 'כן' : '')} />{f.t}</label></div>
  const pick = (o: string) => {
    if (!f.m) return set(f.k, v === o ? '' : o)
    const now = Array.isArray(v) ? v : []
    set(f.k, now.includes(o) ? now.filter(x => x !== o) : f.k === 'type' && now.length > 1 ? [now[1], o] : [...now, o])
  }
  const old = prev && f.i < 4 && !['therapist', 'client', 'date', 'nxt', 'parent'].includes(f.k) && visible(prev, f) ? val(prev, f) : '', changed = old && old !== val(a, f)
  return <div className={'q' + (f.p ? ' sub' : '')}>
    {f.o ? <><span className="label" id={id + '_l'}>{f.t}</span><div id={id} tabIndex={-1} className={f.face ? 'faces' : 'chips'} role="group" aria-labelledby={id + '_l'}>{f.o.map((o, i) =>
      <button type="button" key={o} aria-pressed={Array.isArray(v) ? v.includes(o) : v === o} onClick={() => pick(o)}>{f.face && <span aria-hidden dangerouslySetInnerHTML={{ __html: face(i) }} />}{o}</button>)}</div></>
      : <><label htmlFor={id}>{f.t}</label>{f.l ? <textarea id={id} value={text} onChange={e => set(f.k, e.target.value)} /> : <input id={id} autoComplete="off" type={f.type ?? 'text'} inputMode={f.num && 'numeric'} value={text} onChange={e => set(f.k, e.target.value)} />}</>}
    {changed && <p className="was small mute">באבחון הקודם: {f.type ? nice(old) : old}</p>}
  </div>
}

const Plan = ({ a }: { a: Assessment }) => {
  const save = (plan: Assessment['plan']) => st.editDraft(a.id, { plan })
  return <><h2>תכנית עבודה</h2><p className="mute">הפעולות לפי סדר הביצוע.</p>
    {a.plan.map((r, i) => <div className="plan" key={i}><div><h3>שלב {i + 1}</h3>
      {i > 0 && <button type="button" className="link" aria-label={`העברת שלב ${i + 1} למעלה`} onClick={() => save(a.plan.map((x, j) => j === i - 1 ? a.plan[i] : j === i ? a.plan[i - 1] : x))}>למעלה</button>}
      {a.plan.length > 1 && <button type="button" className="link" aria-label={`מחיקת שלב ${i + 1}`} onClick={() => save(a.plan.filter((_, j) => j !== i))}>מחיקה</button>}</div>
      {PLAN_COLUMNS.map(([k, t]) => <label key={k}>{t}<textarea id={`p_${i}_${k}`} value={r[k] ?? ''} onChange={e => save(a.plan.map((x, j) => j === i ? { ...x, [k]: e.target.value } : x))} /></label>)}</div>)}
    <button type="button" className="b" style={{ marginTop: 14 }} onClick={() => save([...a.plan, {}])}>הוספת שלב</button></>
}

const Reapprove = ({ a }: { a: Assessment }) => {
  const from = a.prefilledFrom && st.assessment(a.prefilledFrom)
  if (!from) return null
  return <div className="note"><p>התשובות על בריאות והרגלים הועתקו מהאבחון של <bdi>{day(from.signedAt!)}</bdi>. צריך לעבור עליהן יחד ולעדכן מה שהשתנה.</p>
    <label className="check"><input id="confirm" type="checkbox" checked={!!a.confirmed} onChange={e => st.editDraft(a.id, { confirmed: e.target.checked })} />עברנו על התשובות והן נכונות להיום</label></div>
}

const Finish = ({ a, jump }: { a: Assessment; jump: (step: number, id: string) => void }) => {
  const { busy, error, run } = useBusy(), miss = missing(a), wait = a.prefilledFrom && !a.confirmed
  return <><h2>בדיקה לפני חתימה</h2>
    {miss.length > 0 && <div className="note"><p><b>{miss.length === 1 ? 'פריט אחד עדיין ריק' : `${miss.length} פריטים עדיין ריקים`}.</b> אפשר להשלים, או לחתום כך.</p><ul>{miss.map(m => <li key={m.id}><button className="link" onClick={() => jump(m.step, m.id)}>{m.t}</button></li>)}</ul></div>}
    <Reapprove a={a} />
    <Doc lines={buildDoc(a, st.prefillNote(a))} />
    <h2 id="sign">חתימת מטופל/ת להסכמה לטיפול</h2><Signature sig={a.sig} onChange={sig => st.editDraft(a.id, { sig })} />
    <p className="small mute">שינוי באחת התשובות אחרי החתימה מוחק אותה, כדי שהחתימה תתאים תמיד למה שהוצג.</p>
    {a.sig.length > 0 && <button type="button" className="link" onClick={() => st.editDraft(a.id, { sig: [] })}>ניקוי החתימה</button>}
    {error && <Problem>{error}</Problem>}
    <p style={{ marginTop: 20 }}><button className="b main" disabled={busy || !a.sig.length || !!wait} onClick={() => run(async () => { await st.sign(a.id); scrollTo(0, 0) })}>{busy ? 'שומר…' : 'שמירה ונעילה'}</button></p>
    <p className="small mute">{!a.sig.length ? 'הכפתור ייפתח אחרי חתימה.' : wait ? 'הכפתור ייפתח אחרי אישור תשובות הבריאות.' : 'אחרי הנעילה אי אפשר לשנות את האבחון. תיקון נשמר כגרסה חדשה, והמקור נשאר בתיק.'}</p></>
}

const Draft = ({ a, step }: { a: Assessment; step: number }) => {
  const [ask, setAsk] = useState(false), { saving, error } = useStore(), prev = st.earlier(a)[0], c = st.client(a.clientId)!, [target, setTarget] = useState('')
  const set = (k: string, v: Value) => st.editDraft(a.id, { v: { ...st.assessment(a.id)!.v, [k]: v } })
  const url = (i: number) => `assessment/${a.id}/${i + 1}`
  useEffect(() => { if (!target) { scrollTo(0, 0); return } const e = document.getElementById(target); e?.scrollIntoView({ block: 'center' }); e?.focus({ preventScroll: true }); setTarget('') }, [step])
  const jump = (i: number, id: string) => { setTarget(id); go(url(i)) }
  const items = (q: Q, i: number) => {
    if (q.h) return <h2 key={i}>{q.h}</h2>
    if (q.flags) { const f = flags(a); return (f.length > 0 || c.alerts) && <div className="note warn" key={i}>{c.alerts && <><h3>אזהרות ורגישויות</h3><p className="pre">{c.alerts}</p></>}{f.length > 0 && <><h3>סומן "כן" בשאלון הבריאות</h3><ul>{f.map(x => <li key={x}>{x}</li>)}</ul></>}</div> }
    if (q.plan) return <Plan key={i} a={a} />
    if (q.end) return <Finish key={i} a={a} jump={jump} />
    return visible(a, q as F) && <Question key={q.k} a={a} f={q as F} prev={prev} set={set} />
  }
  return <main className="draft"><aside><a className="back" href={'#/client/' + c.id}>חזרה לתיק של {c.name}</a>
    <h1 style={{ fontSize: '1.625rem' }}>{a.replaces ? 'תיקון אבחון' : 'גיליון אבחון עור'}</h1><p className="where">{STEPS[step][0]}, שלב {step + 1} מתוך 5</p>
    <nav className="steps" aria-label="שלבי האבחון">{STEPS.map(([t], i) => { const done = i !== step && stepDone(a, i)
      return <a key={t} href={'#/' + url(i)} className={done ? 'done' : undefined} aria-current={i === step ? 'step' : undefined}><Slice state={i === step ? 'now' : done ? 'done' : 'next'} /><span className="t">{t}</span>{done && <small className="t">הושלם</small>}</a> })}</nav></aside><div>
    {!step && c.alerts && <div className="note warn"><h3>אזהרות ורגישויות</h3><p className="pre">{c.alerts}</p></div>}
    {step < 2 && FIELDS.some(f => isHealth(f)) && <Reapprove a={a} />}
    <div className="form">{STEPS[step][1].map(items)}</div>
    {step % 4 === 0 && <p style={{ marginTop: 40 }}><button className="link alert" onClick={() => setAsk(true)}>מחיקת הטיוטה</button></p>}
    <div className="foot">{step > 0 ? <a className="b" href={'#/' + url(step - 1)}>הקודם</a> : <span />}
      <span className="small mute" role="status">{error ? 'לא נשמר' : saving ? 'שומר…' : 'הטיוטה שמורה'}</span>{step < 4 ? <a className="b main" href={'#/' + url(step + 1)}>הבא</a> : <button className="b" onClick={() => document.getElementById('sign')?.scrollIntoView({ block: 'start' })}>לחתימה</button>}</div>
    {ask && <Confirm title="למחוק את הטיוטה?" action="מחיקת הטיוטה" bad onClose={() => setAsk(false)} onYes={async () => { await st.deleteDraft(a.id); go('client/' + c.id, true) }}><p>כל מה שמולא באבחון הזה יימחק. אבחונים חתומים לא ישתנו.</p></Confirm>}
  </div></main>
}

const Signed = ({ a }: { a: Assessment }) => {
  const { busy, error, run } = useBusy(), c = st.client(a.clientId)!, by = st.correctedBy(a), from = a.replaces && st.assessment(a.replaces)
  return <main><a className="back" href={'#/client/' + c.id}>חזרה לתיק של {c.name}</a>
    <div className="top"><div><h1>גיליון אבחון עור</h1><p style={{ margin: '4px 0 0' }}>נחתם ונעול, <bdi>{stamp(a.signedAt!)}</bdi></p></div>
      <div className="row"><button className="b main" disabled={busy} onClick={() => run(async () => { if (await deliver(await pdf([{ title: 'גיליון אבחון עור', lines: a.doc!, sig: a.sig, signedOn: 'נחתם ' + stamp(a.signedAt!) }]), `wedge-assessment-${st.visitDate(a)}.pdf`)) st.exported(c.id, 'אבחון נשמר כקובץ PDF') })}>{busy ? 'מכין…' : 'שמירה כ-PDF'}</button>
        {st.earlier(a).length > 0 && <a className="b" href={`#/assessment/${a.id}/compare`}>השוואה לאבחון קודם</a>}
        {!by && <button className="b" onClick={() => go('assessment/' + st.correct(a.id))}>תיקון</button>}</div></div>
    {error && <Problem>{error}</Problem>}
    {by && <p className="note">האבחון הזה הוחלף ב<a href={'#/assessment/' + by.id}>גרסה מתוקנת מ-<bdi>{stamp(by.signedAt!)}</bdi></a>.</p>}
    {from && <p className="note">זו גרסה מתוקנת. <a href={'#/assessment/' + from.id}>המקור מ-<bdi>{stamp(from.signedAt!)}</bdi></a> נשמר בתיק.</p>}
    <Doc lines={a.doc!} /><h2 style={{ margin: '32px 0 12px' }}>חתימת מטופל/ת להסכמה לטיפול</h2><Signature sig={a.sig} /></main>
}

const Compare = ({ a }: { a: Assessment }) => {
  const list = st.earlier(a), [id, setId] = useState(a.replaces && list.some(x => x.id === a.replaces) ? a.replaces : list[0]?.id), b = list.find(x => x.id === id), diff = b ? compare(b, a) : []
  const when = (x: Assessment) => b && day(b.signedAt!) === day(a.signedAt!) ? stamp(x.signedAt!) : day(x.signedAt!)
  return <main><a className="back" href={'#/assessment/' + a.id}>חזרה לאבחון</a><h1>מה השתנה</h1>
    {!b ? <p>אין אבחון קודם להשוואה.</p> : <><div className="field" style={{ maxWidth: 360, marginTop: 20 }}><label htmlFor="with">השוואה לאבחון מתאריך</label><select id="with" value={id} onChange={e => setId(e.target.value)}>{list.map(x => <option key={x.id} value={x.id}>{stamp(x.signedAt!)}</option>)}</select></div>
      {diff.length ? STEPS.map(([t], i) => { const d = diff.filter(x => x.step === i); return d.length > 0 && <section key={t} style={{ marginTop: 28 }}><h2>{t}</h2><table className="stack"><thead><tr><th>סעיף</th><th><bdi>{when(b)}</bdi></th><th><bdi>{when(a)}</bdi></th></tr></thead>
        <tbody>{d.map(x => <tr key={x.t}><th scope="row">{x.t}</th><td data-l={when(b)}>{x.before || 'לא מולא'}</td><td data-l={when(a)}><b>{x.after || 'לא מולא'}</b></td></tr>)}</tbody></table></section> }) : <p>אין הבדלים בין שני האבחונים.</p>}</>}</main>
}

export const AssessmentPage = ({ a, part }: { a: Assessment; part?: string }) =>
  a.status === 'signed' ? part === 'compare' ? <Compare key={a.id} a={a} /> : <Signed key={a.id} a={a} /> : <Draft key={a.id} a={a} step={Math.min(4, Math.max(0, (Number(part) || 1) - 1))} />
