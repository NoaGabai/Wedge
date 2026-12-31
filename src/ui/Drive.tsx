// Everything the user sees about Google Drive: connecting, reconnecting, the state of the sync, and opening a new device.
import { useEffect, useState } from 'react'
import * as st from '../lib/store'
import { stamp } from '../lib/dates'
import { Confirm, Field, Problem, useBusy, useStore } from './bits'

const DENIED = { denied: 'החיבור לא אושר ב-Google. אפשר לנסות שוב.', scope: 'כדי לשמור בדרייב צריך לסמן במסך של Google את האישור לקבצים של וואדג׳. אפשר לנסות שוב.' }
/** Opens Google and calls back with its approval. `returned` runs also when Google came back in this same window. */
const useGoogle = (approved: () => Promise<string | void>) => {
  const [away, setAway] = useState(false), b = useBusy()
  useEffect(() => { if (st.driveReturned(true)) void b.run(approved) }, [])
  const open = (email?: string) => { b.setError(''); setAway(true); st.driveSignIn(a => { setAway(false); if (a.error) return b.setError(DENIED[a.error]); st.driveToken(a.token); void b.run(approved) }, email) }
  return { ...b, away, open }
}
const Away = () => <p role="status" className="small mute">ממשיכים בחלון של Google. אם הוא נסגר, לוחצים שוב.</p>
const REFUSED = { account: 'נבחר חשבון Google אחר מזה שמחובר כאן. צריך לבחור את אותו חשבון.', code: '', empty: '' }
const PROBLEMS: Record<string, string> = {
  full: 'אין מקום פנוי ב-Google Drive. השינויים נשמרים במכשיר ויעלו כשיתפנה מקום.',
  key: 'הדרייב הוגדר מחדש ממכשיר אחר. צריך להתחבר שוב ולהזין את קוד השחזור שלו.',
  update: 'המידע בדרייב נשמר בגרסה חדשה יותר. צריך לעדכן את וואדג׳ במכשיר הזה.',
  broken: 'קובץ אחד או יותר בדרייב נפגמו ולא נפתחו כאן. כדאי לפתוח את וואדג׳ במכשיר שבו התיקים מופיעים, והוא יעלה אותם מחדש.',
  '': 'הסנכרון לדרייב נעצר בגלל תקלה. השינויים נשמרים במכשיר, וננסה שוב בעוד דקה.',
}
const count = (n: number) => n === 1 ? 'שינוי בתיק אחד מחכה' : `שינויים ב-${n} תיקים מחכים`

/** Shown above the page only when the user has something to do. */
export const DriveStrip = () => {
  const s = st.driveStatus(), g = useGoogle(async () => { const r = await st.driveConnect(); if (!r.ok) { if (r.why === 'code') location.hash = '/settings'; return REFUSED[r.why] } })
  if (s.phase === 'problem' && s.problem) return <div className="strip"><div><p>{PROBLEMS[s.problem]}</p>{s.problem === 'key' && <a className="link" href="#/settings">להגדרות</a>}</div></div>
  if (s.phase !== 'reconnect' && !g.busy && !g.error) return null
  return <div className="strip"><div><p>{g.error || `החיבור ל-Google Drive פג. ${s.waiting ? count(s.waiting) + ' לעלייה.' : 'שינויים חדשים יישמרו במכשיר ויעלו אחרי ההתחברות.'}`}</p>
    <button className="link" disabled={g.busy} onClick={() => g.open(s.email)}>{g.busy ? 'מתחבר…' : 'התחברות מחדש'}</button></div></div>
}

export const DriveSection = () => {
  useStore()
  const s = st.driveStatus(), [code, setCode] = useState(''), [ask, setAsk] = useState(false), [off, setOff] = useState(false)
  const finish = async (typed?: string) => {
    const r = await st.driveConnect(typed)
    if (r.ok) { setAsk(false); setCode(''); return }
    if (r.why !== 'code') return REFUSED[r.why]
    setAsk(true); if (typed) return 'קוד השחזור אינו מתאים לדרייב הזה.'
  }
  const g = useGoogle(finish), connected = s.phase !== 'off', again = s.phase === 'reconnect' || s.problem === 'key'
  return <section><h2>Google Drive</h2>
    {!connected ? <p>כל שמירה תעלה מוצפנת ל-Google Drive שלך, ואפשר יהיה לפתוח את התיקים גם ממכשיר אחר. וואדג׳ רואה בדרייב רק את הקבצים שהיא יצרה.</p>
      : <><p>מחובר לחשבון <bdi dir="ltr">{s.email}</bdi>.</p><p role="status">{s.phase === 'busy' ? 'מסנכרן…' : s.phase === 'reconnect' ? `החיבור פג. ${s.waiting ? count(s.waiting) + ' לעלייה.' : ''}` : s.phase === 'offline' ? `אין כרגע חיבור לדרייב. ${s.waiting ? count(s.waiting) + ' לעלייה.' : ''} ננסה שוב בעוד דקה.` : s.phase === 'problem' ? PROBLEMS[s.problem] : s.waiting ? count(s.waiting) + ' לעלייה.' : s.last ? <>הכול שמור בדרייב, <bdi>{stamp(s.last)}</bdi>.</> : 'הסנכרון הראשון מתחיל.'}</p></>}
    {ask ? <form style={{ maxWidth: 520 }} onSubmit={e => { e.preventDefault(); void g.run(() => finish(code)) }}>
      <p>בדרייב הזה כבר יש מידע ממכשיר אחר. קוד השחזור של אותו מכשיר יחבר בין שניהם, ומעכשיו הוא יהיה קוד השחזור גם כאן. קובצי גיבוי שנשמרו כאן קודם ימשיכו להיפתח רק עם הקוד הישן.</p>
      <Field id="dcode" label="קוד השחזור של המכשיר האחר"><input id="dcode" dir="ltr" autoCapitalize="characters" autoComplete="off" spellCheck={false} value={code} onChange={e => setCode(e.target.value)} /></Field>
      {g.error && <Problem>{g.error}</Problem>}<button className="b main" disabled={g.busy || !code}>{g.busy ? 'בודק…' : 'חיבור המכשירים'}</button></form>
      : <>{g.error && <Problem>{g.error}</Problem>}{g.away && <Away />}
        <div className="row">{!connected || again ? <button className="b main" disabled={g.busy} onClick={() => g.open(connected ? s.email : undefined)}>{g.busy ? 'מתחבר…' : connected ? 'התחברות מחדש' : 'חיבור ל-Google Drive'}</button>
          : <button className="b" disabled={s.phase === 'busy'} onClick={() => void st.driveSync()}>סנכרון עכשיו</button>}
          {connected && <button className="link" onClick={() => setOff(true)}>ניתוק</button>}</div></>}
    {off && <Confirm title="לנתק את Google Drive?" action="ניתוק" onClose={() => setOff(false)} onYes={() => st.driveOff()}><p>התיקים יישארו במכשיר הזה וגם בדרייב, אבל שינויים חדשים לא יעלו.</p>{s.waiting > 0 && <p><b>{count(s.waiting)} לעלייה ולא יגיעו לדרייב.</b></p>}<p>כדי למחוק את המידע מהדרייב, מוחקים שם את התיקייה "Wedge (לא למחוק)" ומרוקנים את האשפה.</p></Confirm>}
  </section>
}

/** On a new device: Google first, then the recovery code. */
export const DriveOpen = ({ newCode, valid, code, onDone }: { newCode: React.ReactNode; valid: () => boolean; code: string; onDone: () => void }) => {
  const [ready, setReady] = useState(false), [rec, setRec] = useState(''), g = useGoogle(async () => { setReady(true) }), form = useBusy()
  if (!ready) return <><p>מתחברים לחשבון Google שבו נשמר המידע, ואז מזינים את קוד השחזור.</p>{g.error && <Problem>{g.error}</Problem>}{g.away && <Away />}<button className="b main" disabled={g.busy} onClick={() => g.open()}>התחברות ל-Google</button></>
  return <form onSubmit={e => { e.preventDefault(); if (valid()) void form.run(async () => {
    const r = await st.startFromDrive(rec, code)
    if (r.ok) return onDone()
    if (r.why === 'empty') { setReady(false); g.setError('לא נמצא מידע של וואדג׳ בחשבון הזה. ייתכן שהמידע נשמר בחשבון Google אחר.') } else return 'קוד השחזור אינו מתאים למידע שבדרייב.'
  }) }}>
    <Field id="rcode" label="קוד השחזור" hint="הקוד בן 16 התווים מהמכשיר הראשון. הוא מופיע שם גם בהגדרות."><input id="rcode" dir="ltr" autoCapitalize="characters" autoComplete="off" spellCheck={false} value={rec} onChange={e => setRec(e.target.value)} aria-describedby="rcode-hint" /></Field>
    {newCode}{form.error && <Problem>{form.error}</Problem>}<button className="b main" disabled={form.busy || !rec}>{form.busy ? 'פותח…' : 'פתיחת התיקים'}</button></form>
}
