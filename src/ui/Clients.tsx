import { useState } from 'react'
import * as st from '../lib/store'
import { age, day, nice, stamp } from '../lib/dates'
import type { Client } from '../lib/types'
import { pdf, deliver, type Sheet } from '../lib/pdf'
import { STEPS } from '../lib/schema'
import { stepDone } from '../lib/form'
import { Confirm, Field, Problem, go, useBusy } from './bits'
import { Profile, photoLabel } from './Photos'

const count = (n: number, one: string, many: string) => n === 1 ? one : `${n} ${many}`
let lastSearch = '' // kept when coming back from a file

export const Clients = ({ archived }: { archived: boolean }) => {
  const [q, setQ] = useState(lastSearch), list = st.search(q, archived), any = st.clients().some(c => c.archived === archived), stored = st.clients().filter(c => c.archived).length
  const drafts = archived || q.trim() ? [] : st.openDrafts()
  return <main>
    {archived && <a className="back" href="#/">חזרה ללקוחות</a>}
    <div className="top"><h1>{archived ? 'ארכיון' : 'מי אצלך עכשיו?'}</h1>{!archived && <a className={'b' + (any ? '' : ' main')} href="#/new">תיק חדש</a>}</div>
    {any && <Field id="search" label="חיפוש לפי שם או טלפון"><input id="search" type="search" autoComplete="off" value={q} onChange={e => { lastSearch = e.target.value; setQ(lastSearch) }} /></Field>}
    {drafts.length > 0 && <><h2 style={{ marginBottom: 12 }}>אבחונים פתוחים</h2><ul className="open">{drafts.map(a => { const next = [0, 1, 2, 3].find(i => !stepDone(a, i)) ?? 4
      return <li key={a.id}><div><b>{st.client(a.clientId)!.name}</b><span>{STEPS[next][0]}, שלב {next + 1} מתוך 5</span></div><a className="b main" href={`#/assessment/${a.id}/${next + 1}`} aria-label={'המשך האבחון של ' + st.client(a.clientId)!.name}>המשך</a></li> })}</ul><h2 style={{ marginBottom: 12 }}>כל הלקוחות</h2></>}
    {list.length ? <ul className="rows">{list.map(c => {
      const a = st.assessments(c.id), draft = a.some(x => x.status === 'draft'), last = a.find(x => x.status === 'signed')
      return <li key={c.id}><a href={'#/client/' + c.id}><b>{c.name}</b><span className="small">{draft ? 'יש טיוטה פתוחה' : last ? <>אבחון <bdi>{day(last.signedAt!)}</bdi></> : 'אין אבחון'}</span>
        <span className="mute"><bdi dir="ltr">{c.phone}</bdi></span>{c.alerts && <span className="alert small cut">{c.alerts}</span>}</a></li>
    })}</ul> : any ? <p>לא נמצא תיק שמתאים לחיפוש "{q}".{!archived && stored > 0 && <> אפשר לחפש גם <a href="#/archive">בארכיון</a>.</>}</p>
      : !archived && st.driveStatus().filling && st.driveStatus().phase === 'busy' ? <p role="status">התיקים מגיעים מהדרייב…</p> : <p>{archived ? 'הארכיון ריק.' : 'עדיין אין תיקים. התיק הראשון נפתח עם שם בלבד, ואת השאר אפשר להשלים אחר כך.'}</p>}
    {!archived && stored > 0 && <p style={{ marginTop: 20 }}><a className="back" href="#/archive">{count(stored, 'תיק אחד בארכיון', 'תיקים בארכיון')}</a></p>}
  </main>
}

export const ClientForm = ({ c }: { c?: Client }) => {
  const [f, setF] = useState<st.ClientFields>({ name: c?.name ?? '', phone: c?.phone ?? '', birth: c?.birth ?? '', alerts: c?.alerts ?? '', notes: c?.notes ?? '' }), [error, setError] = useState('')
  const [from] = useState(f)
  const on = (k: keyof st.ClientFields) => ({ id: k, value: f[k], onChange: (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value }) })
  const same = st.samePhone(f.phone, c?.id), back = c ? 'client/' + c.id : ''
  return <main className="narrow"><h1 style={{ marginBottom: 20 }}>{c ? 'עריכת פרטים' : 'תיק חדש'}</h1>
    <form onSubmit={e => { e.preventDefault(); const later = (e.nativeEvent as SubmitEvent).submitter?.id === 'later', clean = { ...f, name: f.name.trim(), phone: f.phone.trim(), alerts: f.alerts.trim(), notes: f.notes.trim() }
      if (!clean.name) { setError('צריך למלא שם כדי לשמור את התיק.'); document.getElementById('name')?.focus(); return }
      if (c) { st.editClient(c.id, clean, from); go(back, true) } else { const id = st.addClient(clean); go('client/' + id, true); if (!later) go('assessment/' + st.startAssessment(id)) } }}>
      <Field id="name" label="שם מלא" error={error}><input {...on('name')} autoComplete="off" aria-invalid={!!error} /></Field>
      <Field id="phone" label="טלפון"><input {...on('phone')} type="tel" dir="ltr" autoComplete="off" />{same && <p className="small">המספר כבר שמור בתיק של <a href={'#/client/' + same.id}>{same.name}</a>.</p>}</Field>
      <Field id="birth" label="תאריך לידה"><input {...on('birth')} type="date" max={new Date().toISOString().slice(0, 10)} /></Field>
      <Field id="alerts" label="אזהרות ורגישויות" hint="מה שחייבים לראות לפני טיפול, למשל אלרגיה. מופיע מודגש ברשימת הלקוחות, בראש התיק ובתוך כל אבחון."><textarea {...on('alerts')} aria-describedby="alerts-hint" /></Field>
      <Field id="notes" label="הערות כלליות" hint="מידע שטוב לזכור, למשל העדפה לשעות הבוקר. מופיע רק בפרטי התיק, בלי הדגשה."><textarea {...on('notes')} aria-describedby="notes-hint" /></Field>
      <div className="row"><button className="b main">{c ? 'שמירת השינויים' : 'שמירה ומעבר לאבחון עור'}</button>{!c && <button className="b" id="later">שמירה, האבחון אחר כך</button>}<a className={c ? 'b' : 'link'} href={'#/' + back}>ביטול</a></div></form></main>
}

export const ClientPage = ({ c }: { c: Client }) => {
  const [ask, setAsk] = useState(false), { busy, error, run } = useBusy()
  const visits = st.treatments(c.id), list = st.assessments(c.id), n = age(c.birth), drafts = list.filter(a => a.status === 'draft'), signed = list.filter(a => a.status === 'signed'), open = drafts.find(a => !a.replaces)
  const save = () => run(async () => {
    const sheets: Sheet[] = [{ title: 'תיק: ' + c.name, lines: [{ t: 'טלפון', v: c.phone }, { t: 'תאריך לידה', v: c.birth && nice(c.birth) }, { t: 'אזהרות ורגישויות', v: c.alerts }, { t: 'הערות כלליות', v: c.notes }, { t: 'התיק נפתח', v: day(c.created) }, { t: 'אבחונים חתומים', v: String(signed.length) }] },
      ...signed.map(a => ({ title: 'גיליון אבחון עור', lines: a.doc!, sig: a.sig, signedOn: 'נחתם ' + stamp(a.signedAt!) }))]
    for (const t of visits) {
      const pictures = []
      for (const p of st.treatmentPhotos(t.id)) { const bytes = await st.readPhoto(p.id); if (bytes) pictures.push({ label: photoLabel(p), bytes }) }
      sheets.push({ title: 'טיפול מ-' + nice(t.date), lines: [{ t: 'מה נעשה', v: t.text }], pictures })
    }
    if (await deliver(await pdf(sheets), 'wedge-client-file.pdf')) st.exported(c.id, 'התיק נשמר כקובץ PDF')
  })
  return <main>
    <a className="back" href={c.archived ? '#/archive' : '#/'}>{c.archived ? 'חזרה לארכיון' : 'חזרה ללקוחות'}</a>
    <div className="top"><h1>{c.name}</h1><button className="b main" onClick={() => go('assessment/' + st.startAssessment(c.id))}>{open ? 'המשך האבחון הפתוח' : 'אבחון חדש'}</button></div>
    <Profile clientId={c.id} name={c.name} />
    {c.archived && <p className="note">התיק בארכיון ולא מופיע ברשימת הלקוחות.</p>}
    {c.alerts && <div className="note warn"><h3>אזהרות ורגישויות</h3><p className="pre">{c.alerts}</p></div>}
    <dl className="facts"><div><dt>טלפון</dt><dd>{c.phone ? <a className="back" style={{ whiteSpace: 'nowrap' }} href={'tel:' + c.phone.replace(/[^\d+]/g, '')}><bdi dir="ltr">{c.phone}</bdi></a> : 'לא מולא'}</dd></div>
      <div><dt>תאריך לידה</dt><dd>{c.birth ? <><bdi>{nice(c.birth)}</bdi>{n !== null && ` (גיל ${n})`}</> : 'לא מולא'}</dd></div>
      {c.notes && <div><dt>הערות כלליות</dt><dd className="pre">{c.notes}</dd></div>}</dl>
    <p style={{ marginTop: 8 }}><a className="back" href={`#/client/${c.id}/edit`}>עריכת פרטים</a></p>
    <section><h2>אבחונים</h2>{list.length ? <ul className="rows">{[...drafts, ...signed].map(a => {
      const by = st.correctedBy(a)
      return <li key={a.id}><a href={'#/assessment/' + a.id}><b>{a.status === 'draft' ? (a.replaces ? 'תיקון, טיוטה' : 'טיוטה') : <bdi>{day(a.signedAt!)}</bdi>}</b>
        <span>{a.status === 'draft' ? <>עודכנה <bdi>{stamp(a.updated)}</bdi></> : by ? 'הוחלף בתיקון' : a.replaces ? 'חתום, גרסה מתוקנת' : 'חתום'}</span><span className="mute">{[a.v.type].flat().filter(Boolean).join(', ')}</span></a></li>
    })}</ul> : <p>עדיין אין אבחונים בתיק.</p>}</section>
    <section><div className="top" style={{ marginBottom: 12 }}><h2>טיפולים ותמונות</h2><button className="b" onClick={() => go('treatment/' + st.addTreatment(c.id))}>טיפול חדש</button></div>
      {visits.length ? <ul className="rows">{visits.map(t => { const k = st.treatmentPhotos(t.id).length
        return <li key={t.id}><a href={'#/treatment/' + t.id}><b><bdi>{nice(t.date)}</bdi></b><span>{k ? count(k, 'תמונה אחת', 'תמונות') : 'בלי תמונות'}</span>{t.text && <span className="mute cut">{t.text}</span>}</a></li> })}</ul> : <p>עדיין אין טיפולים בתיק.</p>}</section>
    <section><h2>ניהול התיק</h2>{error && <Problem>{error}</Problem>}<div className="row"><button className="b" disabled={busy} onClick={save}>{busy ? 'מכין את הקובץ…' : 'שמירת התיק כ-PDF'}</button>
      <button className="b" onClick={() => st.archive(c.id, !c.archived)}>{c.archived ? 'החזרה מהארכיון' : 'העברה לארכיון'}</button></div>
      <details style={{ marginTop: 16 }}><summary>יומן צפיות ושינויים</summary><ul className="rows">{st.logs(c.id).slice(0, 200).map(l => <li key={l.id}><div className="still"><span>{l.act}</span><bdi className="mute num">{stamp(l.at)}</bdi></div></li>)}</ul></details>
      <p style={{ marginTop: 40 }}><button className="link alert" onClick={() => setAsk(true)}>מחיקת התיק</button></p></section>
    {ask && <Confirm title={`למחוק את התיק של ${c.name}?`} action="מחיקה לצמיתות" bad onClose={() => setAsk(false)} onYes={async () => { await st.deleteClient(c.id); go('', true) }}>
      <p>הפרטים, האבחונים, הטיפולים, התמונות והיומן יימחקו מהמכשיר, וגם מהעותקים האוטומטיים שבו. אי אפשר לבטל את המחיקה.</p>{st.driveStatus().phase !== 'off' && <p>התיק יימחק גם מ-Google Drive, ומכל מכשיר מחובר בפעם הבאה שהוא יסתנכרן.</p>}<p>קובצי גיבוי ששמרת מחוץ לאפליקציה עדיין מכילים את התיק, וצריך למחוק אותם בנפרד.</p></Confirm>}
  </main>
}
