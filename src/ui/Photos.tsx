import { useEffect, useId, useRef, useState, type ReactNode } from 'react'
import * as st from '../lib/store'
import { shrink } from '../lib/photo'
import { nice, since, span } from '../lib/dates'
import type { Photo, Treatment, Unit } from '../lib/types'
import { Confirm, Field, Problem, go, useBusy, useStore } from './bits'

export const Picture = ({ p, alt }: { p: Photo; alt: string }) => {
  const [url, setUrl] = useState(''), [bad, setBad] = useState<'' | 'missing' | 'broken'>(''), { version } = useStore()
  useEffect(() => {
    let made = '', on = true
    st.readPhoto(p.id).then(b => { if (!on) return; if (!b) return setBad('missing'); setBad(''); made = URL.createObjectURL(new Blob([b], { type: 'image/jpeg' })); setUrl(made) }, e => { console.error(e); if (on) setBad('broken') })
    return () => { on = false; if (made) URL.revokeObjectURL(made) }
  }, [p.id, bad === 'missing' ? version : 0]) // a picture may still be on its way from Drive
  if (bad === 'missing' && st.driveStatus().phase !== 'off') return <span className="small mute">התמונה בדרך מהדרייב</span>
  return bad ? <span className="small alert">התמונה לא נפתחה</span> : <img src={url || undefined} alt={alt} width={p.w} height={p.h} style={{ aspectRatio: `${p.w} / ${p.h}` }} />
}

export const PickPhoto = ({ label, short, target, className = 'b' }: { label: string; short?: string; target: Parameters<typeof st.addPhoto>[0]; className?: string }) => {
  const input = useRef<HTMLInputElement>(null), { busy, error, run } = useBusy(), id = useId(), many = target.role !== 'profile'
  return <><button type="button" className={className} disabled={busy} aria-label={short && label} onClick={() => input.current?.click()}>{busy ? 'שומר…' : short ?? label}</button>
    <input ref={input} id={id} type="file" accept="image/*" multiple={many} hidden aria-label={label} onChange={e => { const files = [...(e.target.files ?? [])]; e.target.value = ''; if (files.length) void run(async () => {
      let failed = 0
      for (const f of files) { const shot = await shrink(f, !many); if (shot) await st.addPhoto(target, shot); else failed++ }
      if (failed) return 'הדפדפן לא הצליח לקרוא את התמונה. כדאי לשמור אותה כ-JPEG ולנסות שוב.'
    }) }} />{error && <Problem>{error}</Problem>}</>
}

export const Profile = ({ clientId, name }: { clientId: string; name: string }) => {
  const p = st.profilePhoto(clientId), [ask, setAsk] = useState(false)
  return <div className="profile">{p && <Picture key={p.id} p={p} alt={'תמונת פרופיל של ' + name} />}
    <div className="row"><PickPhoto className="link" label={p ? 'החלפת התמונה' : 'הוספת תמונת פרופיל'} target={{ clientId, role: 'profile' }} />{p && <button className="link" onClick={() => setAsk(true)}>הסרה</button>}</div>
    {p && ask && <Confirm title="להסיר את תמונת הפרופיל?" action="הסרה" bad onClose={() => setAsk(false)} onYes={() => st.deletePhoto(p.id)}><p>התיק עצמו לא ישתנה.</p></Confirm>}</div>
}

export const photoLabel = (p: Photo) => p.role === 'start' ? 'תחילת הטיפול' : p.role === 'end' ? 'סוף הטיפול' : p.after ? 'מעקב, אחרי ' + span(p.after) : 'מעקב'

const After = ({ value, onChange }: { value: { n: number; unit: Unit }; onChange: (v: { n: number; unit: Unit }) => void }) => {
  const id = useId(), [n, setN] = useState(String(value.n))
  return <fieldset className="after"><legend>כמה זמן אחרי הטיפול צולמה?</legend>
    <label className="vh" htmlFor={id + 'n'}>מספר</label><input id={id + 'n'} inputMode="numeric" value={n} onChange={e => { setN(e.target.value); const x = parseInt(e.target.value, 10); if (x > 0 && x < 1000) onChange({ ...value, n: x }) }} onBlur={() => setN(String(value.n))} />
    <label className="vh" htmlFor={id + 'u'}>יחידת זמן</label><select id={id + 'u'} value={value.unit} onChange={e => onChange({ ...value, unit: e.target.value as Unit })}><option value="day">ימים</option><option value="week">שבועות</option><option value="month">חודשים</option></select></fieldset>
}

const Large = ({ p, onClose }: { p: Photo; onClose: () => void }) => {
  const ref = useRef<HTMLDialogElement>(null), [sure, setSure] = useState(false), { busy, error, run } = useBusy()
  useEffect(() => { ref.current?.showModal() }, [])
  return <dialog ref={ref} className="large" onClose={onClose} aria-label={photoLabel(p)}><h2>{photoLabel(p)}</h2><Picture p={p} alt={photoLabel(p)} />
    {p.role === 'follow' && p.after && <After value={p.after} onChange={after => st.editPhoto(p.id, after)} />}
    {error && <Problem>{error}</Problem>}{sure && <p>למחוק את התמונה? אי אפשר לבטל את זה מכאן.</p>}
    <div className="row"><button className="b" autoFocus onClick={() => ref.current?.close()}>סגירה</button>
      {sure ? <button className="b bad" disabled={busy} onClick={() => run(async () => { await st.deletePhoto(p.id) })}>מחיקה</button> : <button className="link alert" onClick={() => setSure(true)}>מחיקת התמונה</button>}</div></dialog>
}

const Group = ({ title, list, children }: { title: string; list: Photo[]; children: ReactNode }) => {
  const [open, setOpen] = useState(''), p = list.find(x => x.id === open)
  return <section><h2>{title}</h2>{list.length > 0 && <ul className="shots">{list.map(x => <li key={x.id}><button type="button" onClick={() => setOpen(x.id)}><Picture p={x} alt={x.role === 'follow' ? 'תמונת מעקב' : photoLabel(x)} />{x.role === 'follow' && <span>{photoLabel(x).replace('מעקב, ', '')}</span>}</button></li>)}</ul>}
    {children}{p && <Large key={p.id} p={p} onClose={() => setOpen('')} />}</section>
}

export const TreatmentPage = ({ t }: { t: Treatment }) => {
  const c = st.client(t.clientId)!, all = st.treatmentPhotos(t.id), of = (r: Photo['role']) => all.filter(p => p.role === r), [ask, setAsk] = useState(false), [after, setAfter] = useState(() => since(t.date))
  const target = (role: Photo['role']) => ({ clientId: c.id, treatmentId: t.id, role })
  return <main><a className="back" href={'#/client/' + c.id}>חזרה לתיק של {c.name}</a><h1>טיפול מ-<bdi>{nice(t.date)}</bdi></h1>
    <div className="pair" style={{ marginTop: 20 }}>
      <Field id="tdate" label="תאריך הטיפול"><input id="tdate" type="date" value={t.date} onChange={e => { if (e.target.value) { st.editTreatment(t.id, { date: e.target.value }); setAfter(since(e.target.value)) } }} /></Field>
      <Field id="ttext" label="מה נעשה"><textarea id="ttext" value={t.text} onChange={e => st.editTreatment(t.id, { text: e.target.value })} /></Field></div>
    <div className="pair sides"><Group title="תחילת הטיפול" list={of('start')}><PickPhoto label="הוספת תמונה מתחילת הטיפול" short="הוספת תמונה" target={target('start')} /></Group>
      <Group title="סוף הטיפול" list={of('end')}><PickPhoto label="הוספת תמונה מסוף הטיפול" short="הוספת תמונה" target={target('end')} /></Group></div>
    <Group title="מעקב" list={of('follow')}><After key={t.date} value={after} onChange={setAfter} /><PickPhoto label="הוספת תמונת מעקב" target={{ ...target('follow'), after }} /></Group>
    <p className="small mute" style={{ marginTop: 32 }}>השינויים נשמרים לבד. התמונות נשמרות מוצפנות באפליקציה, ולא בגלריה של המכשיר.</p>
    <p><button className="link alert" onClick={() => setAsk(true)}>מחיקת הטיפול</button></p>
    {ask && <Confirm title="למחוק את הטיפול?" action="מחיקת הטיפול" bad onClose={() => setAsk(false)} onYes={async () => { await st.deleteTreatment(t.id); go('client/' + c.id, true) }}><p>{all.length ? 'גם התמונות שבו יימחקו. ' : ''}שאר התיק לא ישתנה.</p></Confirm>}</main>
}
