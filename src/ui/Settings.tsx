import { useEffect, useState } from 'react'
import * as st from '../lib/store'
import type { Snapshot } from '../lib/idb'
import { stamp, today } from '../lib/dates'
import { deliver } from '../lib/pdf'
import { Confirm, Field, Problem, useBusy, useStore } from './bits'
import { PickBackup } from './Gate'
import { DriveSection } from './Drive'
import { DRIVE_READY } from '../lib/config'

const files = (n: number) => n === 1 ? 'תיק אחד' : `${n} תיקים`
export const saveBackup = async () => { if (await st.missingPictures()) return 'חלק מהתמונות עדיין בדרך מהדרייב. אפשר לשמור גיבוי אחרי שהסנכרון יסתיים.'; if (await deliver(await st.makeBackup(), `wedge-backup-${today()}.txt`)) st.backupSaved() }

export const Settings = () => {
  const { version } = useStore(), s = st.settings(), [copies, setCopies] = useState<Snapshot[]>([]), [pick, setPick] = useState<Snapshot>(), [file, setFile] = useState<st.Backup>()
  const [show, setShow] = useState(false), [old, setOld] = useState(''), [code, setCode] = useState(''), [msg, setMsg] = useState(''), [safe, setSafe] = useState<boolean>(), exp = useBusy(), chg = useBusy()
  useEffect(() => { void st.copies().then(setCopies) }, [version])
  useEffect(() => { void navigator.storage?.persisted?.().then(setSafe) }, [])
  const linked = st.driveStatus().phase !== 'off' && <p>השחזור יעבור דרך הדרייב גם לשאר המכשירים. תיקים, אבחונים וטיפולים שנוספו מאז יחזרו מהדרייב ולא יימחקו.</p>
  return <main><h1>גיבוי והגדרות</h1>
    {DRIVE_READY && <DriveSection />}
    <section><h2>קובץ גיבוי</h2><p>קובץ מוצפן עם כל התיקים והתמונות, לשמירה מחוץ למכשיר: Google Drive, מחשב או דיסק. הוא נפתח רק עם קוד השחזור, ומשמש גם למעבר למכשיר אחר.</p>
      <p>{s.lastExport ? <>הקובץ האחרון נשמר ב-<bdi>{stamp(s.lastExport)}</bdi>.</> : 'עדיין לא נשמר קובץ גיבוי.'}</p>{exp.error && <Problem>{exp.error}</Problem>}
      <button className="b main" disabled={exp.busy} onClick={() => exp.run(saveBackup)}>{exp.busy ? 'מכין…' : 'שמירת קובץ גיבוי'}</button></section>
    <section><h2>עותקים אוטומטיים במכשיר</h2><p>עותק אחד לכל יום עבודה, שבעה ימים אחורה. הם עוזרים אם משהו נמחק או השתבש, אבל לא אם המכשיר אבד.</p>
      {!copies.length && <p>העותק הראשון יישמר בתוך כמה דקות, או בנעילה.</p>}
      <ul className="rows" hidden={!copies.length}>{copies.map(c => <li key={c.id}><div className="still"><span><bdi className="num">{stamp(c.at)}</bdi>, {files(c.clients)}{c.reason === 'before' && ', לפני שחזור'}</span><button className="link" onClick={() => setPick(c)} aria-label={'שחזור העותק מ-' + stamp(c.at)}>שחזור</button></div></li>)}</ul>
      {safe === false && <p className="small mute" style={{ marginTop: 12 }}>הדפדפן לא התחייב לשמור את המידע כשהמקום במכשיר נגמר. הוספת וואדג׳ למסך הבית וקובץ גיבוי קבוע מקטינים את הסיכון.</p>}</section>
    <section><h2>שחזור מקובץ</h2><details><summary>בחירת קובץ גיבוי</summary><div style={{ maxWidth: 520, marginTop: 12 }}><PickBackup action="בדיקת הקובץ" onRead={async b => setFile(b)} /></div></details></section>
    <section style={{ maxWidth: 520 }}><h2>כניסה ונעילה</h2>
      <Field id="mins" label="נעילה אוטומטית אחרי חוסר שימוש"><select id="mins" value={s.lockMinutes} onChange={e => st.editSettings({ lockMinutes: Number(e.target.value) })}>{[5, 15, 30, 60].map(n => <option key={n} value={n}>{n} דקות</option>)}</select></Field>
      <Field id="ther" label="שם המטפל/ת באבחון חדש"><input id="ther" value={s.therapist} onChange={e => st.editSettings({ therapist: e.target.value })} /></Field>
      <p>{show ? <span className="code" dir="ltr" style={{ display: 'block' }}>{s.recovery}</span> : <button className="link" onClick={() => setShow(true)}>הצגת קוד השחזור</button>}</p>
      <details><summary>החלפת הקוד האישי</summary><form style={{ marginTop: 12 }} onSubmit={e => { e.preventDefault(); setMsg(''); void chg.run(async () => { if (code.length < 6) return 'הקוד החדש צריך להיות באורך 6 תווים לפחות.'; if (!await st.changeCode(old, code)) return 'הקוד הנוכחי שגוי.'; setOld(''); setCode(''); setMsg('הקוד הוחלף.') }) }}>
        <Field id="old" label="הקוד הנוכחי"><input id="old" type="password" dir="ltr" autoComplete="current-password" value={old} onChange={e => setOld(e.target.value)} /></Field>
        <Field id="new" label="קוד חדש"><input id="new" type="password" dir="ltr" autoComplete="new-password" value={code} onChange={e => setCode(e.target.value)} /></Field>
        {chg.error && <Problem>{chg.error}</Problem>}<p role="status">{msg}</p><button className="b" disabled={chg.busy}>החלפת הקוד</button></form></details></section>
    {pick && <Confirm title="לשחזר את העותק הזה?" action="שחזור" onClose={() => setPick(undefined)} onYes={() => st.restoreCopy(pick.id)}><p>כל התיקים יחזרו למצב של <bdi>{stamp(pick.at)}</bdi> ({files(pick.clients)}). מה שהשתנה מאז יוחלף.</p>{linked}<p>לפני השחזור נשמר עותק של המצב הנוכחי, כך שאפשר לחזור אליו.</p></Confirm>}
    {file && <Confirm title="לשחזר מהקובץ?" action="שחזור" onClose={() => setFile(undefined)} onYes={() => st.restoreFile(file)}><p>הקובץ מ-<bdi>{stamp(file.created)}</bdi> ובו {files(file.list.filter(r => r.kind === 'client').length)}. הוא יחליף את {files(st.clients().length)} שבמכשיר עכשיו, ולא יתווסף אליהם.</p>{linked}<p>לפני השחזור נשמר עותק של המצב הנוכחי.</p></Confirm>}
  </main>
}
