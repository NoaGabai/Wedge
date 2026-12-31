import { useEffect, useState } from 'react'
import * as st from '../lib/store'
import { AssessmentPage } from './Assessment'
import { ClientForm, ClientPage, Clients } from './Clients'
import { First, Unlock } from './Gate'
import { TreatmentPage } from './Photos'
import { Settings, saveBackup } from './Settings'
import { DriveStrip } from './Drive'
import { DRIVE_READY } from '../lib/config'
import { Logo, Problem, go, useBusy, useRoute, useStore } from './bits'

/** The main areas. Adding or moving one happens here. */
const AREAS = [{ href: '#/', label: 'לקוחות', icon: 'M12 4.2a3.8 3.8 0 1 0 0 7.6 3.8 3.8 0 0 0 0-7.6M4.5 20c.5-4.2 3.5-6 7.5-6s7 1.8 7.5 6', on: (r: string) => r !== 'settings' }, { href: '#/settings', label: 'גיבוי והגדרות', icon: 'M4 7h9M17 7h3M4 17h3M11 17h9M17 7a2 2 0 1 1-4 0 2 2 0 0 1 4 0M11 17a2 2 0 1 1-4 0 2 2 0 0 1 4 0', on: (r: string) => r === 'settings' }]

const Page = ({ route }: { route: string }) => {
  const [area, id, part] = route.split('/')
  const c = area === 'client' ? st.client(id) : undefined, a = area === 'assessment' ? st.assessment(id) : undefined, t = area === 'treatment' ? st.treatment(id) : undefined, owner = c?.id ?? a?.clientId ?? t?.clientId
  useEffect(() => { if (owner) st.viewed(owner) }, [owner])
  useEffect(() => { if (area !== 'assessment') scrollTo(0, 0); document.title = area === 'settings' ? 'גיבוי והגדרות, וואדג׳' : 'וואדג׳' }, [route])
  if (!area || area === 'archive') return <Clients key={area} archived={area === 'archive'} />
  if (area === 'new') return <ClientForm />
  if (area === 'settings') return <Settings />
  if (c) return part === 'edit' ? <ClientForm key={c.id} c={c} /> : <ClientPage key={c.id} c={c} />
  if (a) return <AssessmentPage a={a} part={part} />
  if (t) return <TreatmentPage key={t.id} t={t} />
  return <main><h1>הדף לא נמצא</h1><p>ייתכן שהתיק נמחק. <a href="#/">לרשימת הלקוחות</a></p></main>
}

const Open = () => {
  const s = useStore(), route = useRoute(), { busy, error, run } = useBusy(), minutes = st.settings().lockMinutes
  const drafting = route.startsWith('assessment/') && st.assessment(route.split('/')[1])?.status === 'draft'
  useEffect(() => {
    let last = Date.now()
    const seen = () => { if (Date.now() - last > minutes * 60_000) void st.lock(); else last = Date.now() }
    const events = ['pointerdown', 'keydown', 'scroll'] as const
    events.forEach(e => addEventListener(e, seen, { passive: true, capture: true }))
    const t = setInterval(() => { if (Date.now() - last > minutes * 60_000) void st.lock() }, 15_000)
    const copy = setInterval(() => void st.autoSnapshot().catch(console.error), 10 * 60_000)
    const hide = () => { if (document.hidden) void st.autoSnapshot().catch(console.error); else if (Date.now() - last > minutes * 60_000) void st.lock() }
    document.addEventListener('visibilitychange', hide)
    return () => { events.forEach(e => removeEventListener(e, seen, { capture: true })); clearInterval(t); clearInterval(copy); document.removeEventListener('visibilitychange', hide) }
  }, [minutes])
  useEffect(() => {
    if (!DRIVE_READY) return
    if (st.driveReturned()) go('settings')
    const sync = () => { if (st.driveStatus().phase !== 'off' && st.driveStatus().phase !== 'reconnect') void st.driveSync() }
    const t = setInterval(() => { if (!document.hidden) sync() }, 60_000)
    document.addEventListener('visibilitychange', sync); addEventListener('online', sync)
    return () => { clearInterval(t); document.removeEventListener('visibilitychange', sync); removeEventListener('online', sync) }
  }, [])
  return <>
    <header className={'bar' + (drafting ? ' quiet' : '')}><a className="name" href="#/"><Logo /></a><nav aria-label="ראשי">{AREAS.map(x => <a key={x.href} href={x.href} aria-current={x.on(route) ? 'page' : undefined}><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" aria-hidden="true"><path d={x.icon} /></svg>{x.label}</a>)}</nav><button onClick={() => void st.lock()}>נעילה</button></header>
    {s.error && <div className="strip"><div><Problem>{s.error}</Problem><button className="link" onClick={() => void st.retry()}>ניסיון נוסף</button></div></div>}
    {!s.error && st.backupDue() && !route.startsWith('assessment') && route !== 'settings' && <div className="strip"><div><p>{error || 'עבר יותר משבוע בלי קובץ גיבוי מחוץ למכשיר.'}</p><button className="link" disabled={busy} onClick={() => run(saveBackup)}>שמירת גיבוי</button></div></div>}
    {DRIVE_READY && !s.error && !route.startsWith('assessment') && route !== 'settings' && <DriveStrip />}
    <Page route={route} />
  </>
}

export const App = () => {
  const { phase } = useStore(), [here, setHere] = useState(false), [bad, setBad] = useState(''), [update, setUpdate] = useState<ServiceWorker>()
  useEffect(() => {
    let gone = () => {}
    const start = async () => { setHere(true); try { await st.boot() } catch (e) { console.error(e); setBad('הדפדפן לא מאפשר לשמור מידע במכשיר. ייתכן שזה חלון פרטי. כדאי לפתוח את וואדג׳ בחלון רגיל.') } }
    // A file preview inside another program blocks forms and storage, so nothing entered there would be kept.
    if (window.self !== window.top) { setBad('הקובץ נפתח בתצוגה מקדימה, ושם אי אפשר להירשם או לשמור מידע. צריך להוריד אותו למחשב ולפתוח אותו ב-Chrome.'); return }
    if (!crypto.subtle) { setBad('הדף נפתח בכתובת לא מאובטחת, ולכן אי אפשר להצפין את המידע. צריך כתובת שמתחילה ב-https.'); return }
    // One window at a time, so two windows cannot overwrite each other.
    try { void navigator.locks.request('wedge', async () => { await start(); await new Promise<void>(r => { gone = r }) }).catch(() => start()) } catch { void start() }
    return () => gone()
  }, [])
  useEffect(() => {
    if (window.self !== window.top || import.meta.env.DEV || import.meta.env.MODE === 'single' || !('serviceWorker' in navigator) || location.protocol !== 'https:' && location.hostname !== 'localhost') return
    void navigator.serviceWorker.register('./sw.js').then(r => {
      const ready = () => { if (r.waiting && navigator.serviceWorker.controller) setUpdate(r.waiting) }
      ready(); r.addEventListener('updatefound', () => r.installing?.addEventListener('statechange', ready))
    }).catch(console.error)
    let had = !!navigator.serviceWorker.controller
    navigator.serviceWorker.addEventListener('controllerchange', () => { if (had) location.reload(); had = true })
  }, [])
  if (bad) return <main className="narrow"><h1>וואדג׳</h1><Problem>{bad}</Problem></main>
  if (!here) return <main className="narrow"><h1>וואדג׳</h1><p>האפליקציה פתוחה בחלון אחר. סגירת החלון ההוא תפתח אותה כאן.</p></main>
  if (phase === 'loading') return null
  return <>{update && phase !== 'open' && <div className="strip"><div><p>יש גרסה חדשה.</p><button className="link" onClick={() => update.postMessage('update')}>עדכון</button></div></div>}
    {phase === 'new' ? <First /> : phase === 'locked' ? <Unlock /> : <Open />}</>
}
