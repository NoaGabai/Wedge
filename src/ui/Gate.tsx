// Before the data is open: first setup, moving in from a backup file, and unlocking.
import { useRef, useState } from 'react'
import * as st from '../lib/store'
import { stamp } from '../lib/dates'
import { Field, Logo, Problem, useBusy } from './bits'
import { DriveOpen } from './Drive'
import { DRIVE_READY } from '../lib/config'

const codeProblem = (a: string, b: string) => a.length < 6 ? 'הקוד צריך להיות באורך 6 תווים לפחות.' : /^(.)\1+$/.test(a) || '01234567890'.includes(a) || '9876543210'.includes(a) ? 'הקוד קל מדי לניחוש. כדאי לבחור קוד אחר.' : a !== b ? 'שני הקודים אינם זהים.' : ''
const NewCode = ({ value, again, set, setAgain, error }: { value: string; again: string; set: (s: string) => void; setAgain: (s: string) => void; error: string }) => <>
  <Field id="code" label="קוד אישי" hint="לפחות 6 תווים, אפשר ספרות ואותיות. הקוד נדרש בכל פתיחה."><input id="code" type="password" autoComplete="new-password" dir="ltr" value={value} onChange={e => set(e.target.value)} aria-describedby="code-hint" aria-invalid={!!error} /></Field>
  <Field id="again" label="הקוד פעם נוספת" error={error}><input id="again" type="password" autoComplete="new-password" dir="ltr" value={again} onChange={e => setAgain(e.target.value)} aria-invalid={!!error} /></Field>
</>
const useNewCode = () => {
  const [code, setCode] = useState(''), [again, setAgain] = useState(''), [error, setError] = useState('')
  return { code, valid: () => { const e = codeProblem(code, again); setError(e); return !e }, field: <NewCode value={code} again={again} set={setCode} setAgain={setAgain} error={error} /> }
}
export const persist = () => { void navigator.storage?.persist?.() }

export const standalone = () => matchMedia('(display-mode: standalone)').matches || !!(navigator as { standalone?: boolean }).standalone
const isApple = () => /iPhone|iPad/.test(navigator.userAgent) || (/Mac/.test(navigator.userAgent) && navigator.maxTouchPoints > 1)

export const First = () => {
  const [way, setWay] = useState<'install' | 'choose' | 'new' | 'file' | 'drive'>(st.driveReturned() ? 'drive' : isApple() && !standalone() ? 'install' : 'choose')
  if (way === 'install') return <main className="narrow"><h1>קודם מוסיפים למסך הבית</h1>
    <p>באייפון ובאייפד המידע נשמר בנפרד בדפדפן ובאפליקציה שבמסך הבית, והדפדפן עלול למחוק אותו אחרי שבוע ללא שימוש. לכן חשוב להתחיל מהמסך הביתי.</p>
    <ol><li>לוחצים על כפתור השיתוף של Safari.</li><li>בוחרים "הוספה למסך הבית".</li><li>פותחים את וואדג׳ מהאייקון החדש.</li></ol>
    <button className="link" onClick={() => setWay('choose')}>המשך בדפדפן, רק לניסיון</button></main>
  if (way === 'choose') return <main className="narrow"><h1 style={{ marginBottom: 24 }}><Logo /></h1>
    <p>תיקי לקוחות ואבחוני עור, שמורים מוצפנים על המכשיר הזה. {DRIVE_READY ? 'מידע יוצא מהמכשיר רק אם מחברים את Google Drive, וגם אז הוא מוצפן.' : 'שום מידע לא נשלח החוצה.'}</p>
    <div className="row"><button className="b main" onClick={() => setWay('new')}>התחלה חדשה</button><button className="b" onClick={() => setWay('file')}>שחזור מקובץ גיבוי</button>{DRIVE_READY && <button className="b" onClick={() => setWay('drive')}>פתיחה מ-Google Drive</button>}</div></main>
  if (way === 'drive') return <FromDrive back={() => setWay('choose')} />
  return way === 'new' ? <Setup back={() => setWay('choose')} /> : <FromFile back={() => setWay('choose')} />
}

const Setup = ({ back }: { back: () => void }) => {
  const [name, setName] = useState(''), [recovery] = useState(st.newRecovery), [step, setStep] = useState(0), [kept, setKept] = useState(false), [copied, setCopied] = useState('')
  const nc = useNewCode(), { busy, error, run } = useBusy()
  if (!step) return <main className="narrow"><button className="link back" onClick={back}>חזרה</button><h1>הגדרה ראשונה</h1>
    <form onSubmit={e => { e.preventDefault(); if (nc.valid()) setStep(1) }} style={{ marginTop: 20 }}>
      <Field id="therapist" label="שם המטפל/ת" hint="יופיע אוטומטית בכל אבחון חדש."><input id="therapist" value={name} onChange={e => setName(e.target.value)} autoComplete="name" /></Field>
      {nc.field}<button className="b main">המשך</button></form></main>
  return <main className="narrow"><button className="link back" onClick={() => setStep(0)}>חזרה</button><h1>קוד השחזור</h1>
    <p style={{ marginTop: 12 }}>הקוד הזה פותח את קובצי הגיבוי, וגם את האפליקציה אם הקוד האישי נשכח. בלי שני הקודים אי אפשר להגיע למידע, ואין מי שיוכל לאפס אותם.</p>
    <p className="code" dir="ltr">{recovery}</p>
    <p><button className="link" onClick={() => navigator.clipboard.writeText(recovery).then(() => setCopied('הועתק'), () => setCopied('ההעתקה נחסמה, אפשר לרשום ביד'))}>העתקת הקוד</button> <span role="status">{copied}</span></p>
    <p>כדאי לשמור אותו מחוץ למכשיר הזה, למשל על דף במקום בטוח.</p>
    <label className="check"><input type="checkbox" checked={kept} onChange={e => setKept(e.target.checked)} />שמרתי את הקוד במקום בטוח</label>
    {error && <Problem>{error}</Problem>}
    <button className="b main" disabled={!kept || busy} onClick={() => run(async () => { await st.setup(nc.code, name.trim(), recovery); persist() })}>{busy ? 'מכין…' : 'פתיחת וואדג׳'}</button></main>
}

export const PickBackup = ({ onRead, children, action }: { onRead: (b: st.Backup) => Promise<string | void>; children?: React.ReactNode; action: string }) => {
  const [code, setCode] = useState(''), file = useRef<HTMLInputElement>(null), { busy, error, run } = useBusy()
  return <form onSubmit={e => { e.preventDefault(); void run(async () => {
    const f = file.current?.files?.[0]
    if (!f) return 'צריך לבחור קובץ גיבוי.'
    const r = await st.readBackup(f, code)
    if (!r.ok) return { file: 'הקובץ אינו גיבוי תקין של וואדג׳, או שנפגם.', newer: 'הקובץ נוצר בגרסה חדשה יותר. צריך לעדכן את האפליקציה.', code: 'קוד השחזור אינו מתאים לקובץ הזה.' }[r.why]
    return onRead(r.backup)
  }) }}>
    <Field id="bfile" label="קובץ גיבוי" hint="שם הקובץ מתחיל ב-wedge-backup."><input id="bfile" type="file" ref={file} aria-describedby="bfile-hint" /></Field>
    <Field id="bcode" label="קוד השחזור" hint="הקוד בן 16 התווים שהוצג בהגדרה הראשונה, במכשיר שממנו נשמר הקובץ."><input id="bcode" dir="ltr" autoCapitalize="characters" autoComplete="off" spellCheck={false} value={code} onChange={e => setCode(e.target.value)} aria-describedby="bcode-hint" /></Field>
    {children}{error && <Problem>{error}</Problem>}<button className="b main" disabled={busy}>{busy ? 'קורא את הקובץ…' : action}</button></form>
}
const FromFile = ({ back }: { back: () => void }) => {
  const [data, setData] = useState<st.Backup>(), nc = useNewCode(), { busy, error, run } = useBusy()
  return <main className="narrow"><button className="link back" onClick={back}>חזרה</button><h1>שחזור מקובץ גיבוי</h1><div style={{ marginTop: 20 }}>
    {!data ? <PickBackup action="המשך" onRead={async b => setData(b)} /> :
      <form onSubmit={e => { e.preventDefault(); if (nc.valid()) void run(async () => { await st.startFromFile(data, nc.code); persist() }) }}>
        <p>הקובץ נפתח: <b>{data.list.filter(r => r.kind === 'client').length} תיקים</b>, נכון ל-<bdi>{stamp(data.created)}</bdi>. נשאר לבחור קוד אישי למכשיר הזה.</p>
        {nc.field}{error && <Problem>{error}</Problem>}<button className="b main" disabled={busy}>{busy ? 'משחזר…' : 'שחזור ופתיחה'}</button></form>}</div></main>
}

const FromDrive = ({ back }: { back: () => void }) => {
  const nc = useNewCode()
  return <main className="narrow"><button className="link back" onClick={back}>חזרה</button><h1>פתיחה מ-Google Drive</h1><div style={{ marginTop: 20 }}><DriveOpen newCode={nc.field} valid={nc.valid} code={nc.code} onDone={persist} /></div></main>
}

export const Unlock = () => {
  const [code, setCode] = useState(''), [forgot, setForgot] = useState(false), [rec, setRec] = useState(''), nc = useNewCode(), { busy, error, setError, run } = useBusy()
  if (forgot) return <main className="narrow"><button className="link back" onClick={() => { setForgot(false); setError('') }}>חזרה</button><h1>כניסה עם קוד השחזור</h1>
    <form style={{ marginTop: 20 }} onSubmit={e => { e.preventDefault(); if (nc.valid()) void run(async () => { if (!await st.unlockWithRecovery(rec, nc.code)) return 'קוד השחזור שגוי.' }) }}>
      <Field id="rec" label="קוד השחזור"><input id="rec" dir="ltr" autoCapitalize="characters" autoComplete="off" spellCheck={false} value={rec} onChange={e => setRec(e.target.value)} /></Field>
      <p>בחירת קוד אישי חדש:</p>{nc.field}{error && <Problem>{error}</Problem>}<button className="b main" disabled={busy}>{busy ? 'פותח…' : 'פתיחה'}</button></form></main>
  return <main className="narrow"><h1 style={{ marginBottom: 32 }}><Logo /></h1><form onSubmit={e => { e.preventDefault(); void run(async () => { if (!await st.unlock(code)) { setCode(''); return 'הקוד שגוי.' } }) }}>
    <Field id="unlock" label="קוד אישי" error={error}><input id="unlock" type="password" dir="ltr" autoFocus autoComplete="current-password" value={code} onChange={e => setCode(e.target.value)} aria-invalid={!!error} /></Field>
    <div className="row"><button className="b main" disabled={busy || !code}>{busy ? 'פותח…' : 'פתיחה'}</button><button type="button" className="link" onClick={() => { setForgot(true); setError('') }}>שכחתי את הקוד</button></div></form></main>
}
