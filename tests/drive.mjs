// Two devices and an invented Google, in a real browser. Needs: VITE_GOOGLE_CLIENT_ID=test npm run build && npm run preview
import { chromium } from 'playwright'
import { mkdirSync } from 'node:fs'
import assert from 'node:assert/strict'
import { fakeDrive } from './fake-drive.mjs'
const URL_ = process.env.URL_ ?? 'http://localhost:4173/', OUT = process.env.OUT ?? '/tmp/wedge-shots'
mkdirSync(OUT, { recursive: true })
const browser = await chromium.launch({ args: ['--lang=he'], ...(process.env.CHROME && { executablePath: process.env.CHROME }) }), g = fakeDrive(), problems = [], seen = new Set()
let answer = 'allow', user = 'may', asked
const device = async (o = {}) => {
  const c = await browser.newContext({ locale: 'he-IL', viewport: { width: 375, height: 740 }, ...o }); c.setDefaultTimeout(10000)
  await c.route('https://accounts.google.com/**', r => {
    const q = asked = new URL(r.request().url()).searchParams, back = q.get('redirect_uri') + '#' + new URLSearchParams(answer === 'allow' || answer === 'unticked' ? { state: q.get('state'), access_token: g.login(user), token_type: 'Bearer', expires_in: '3599', scope: answer === 'allow' ? 'email ' + q.get('scope') : 'email' } : { state: q.get('state'), error: 'access_denied' })
    return r.fulfill({ contentType: 'text/html', headers: { 'cross-origin-opener-policy': 'same-origin' }, body: `<a href="${back.replaceAll('&', '&amp;')}">continue</a>` })
  })
  await c.route('https://www.googleapis.com/**', async r => {
    const q = r.request(), cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' }
    if (q.method() === 'OPTIONS') return r.fulfill({ status: 204, headers: cors })
    const a = await g.handle(q.method(), q.url(), await q.allHeaders(), new Uint8Array(q.postDataBuffer() ?? [])); return r.fulfill({ status: a.status, headers: { ...cors, 'content-type': a.type ?? 'text/plain' }, body: Buffer.from(a.body) })
  })
  c.on('request', r => { const h = new URL(r.url()); if (h.protocol.startsWith('http')) seen.add(h.host) })
  c.on('page', p => { p.on('pageerror', e => problems.push(String(e))); p.on('console', m => { if (m.type() === 'error' && !/401|ERR_INTERNET/.test(m.text())) problems.push(m.text()) }) })
  return c
}
const btn = (p, n) => p.getByRole('button', { name: n, exact: true })
const google = async (p, name) => { const [w] = await Promise.all([p.waitForEvent('popup'), btn(p, name).click()]); const shut = w.waitForEvent('close'); await w.getByText('continue').click(); await shut }
const fits = async (p, name) => { assert(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth), name); await p.screenshot({ path: `${OUT}/${name}.png`, fullPage: true }) }
const synced = p => p.getByText('הכול שמור בדרייב').waitFor()

const A = await device(), p = await A.newPage()
await p.goto(URL_); await fits(p, '30-first'); await btn(p, 'התחלה חדשה').click(); await p.fill('#therapist', 'מטפלת לדוגמה'); await p.fill('#code', 'peach7'); await p.fill('#again', 'peach7'); await btn(p, 'המשך').click(); const recovery = await p.locator('.code').innerText(); await p.getByRole('checkbox').check(); await btn(p, 'פתיחת וואדג׳').click()
await p.getByRole('link', { name: 'תיק חדש' }).click(); await p.fill('#name', 'דנה לדוגמה'); await p.fill('#alerts', 'אספירין'); await p.locator('#later').click(); await p.getByRole('heading', { name: 'דנה לדוגמה' }).waitFor()
assert.equal(seen.size, 1, 'nothing outside before connecting')
await p.goto(URL_ + '#/settings'); await fits(p, '31-settings-off')
answer = 'deny'; await google(p, 'חיבור ל-Google Drive'); await p.getByText('לא אושר').waitFor()
answer = 'unticked'; await google(p, 'חיבור ל-Google Drive'); await p.getByText('צריך לסמן').waitFor()
answer = 'allow'; await google(p, 'חיבור ל-Google Drive'); await synced(p); await fits(p, '32-settings-on')
assert.equal(asked.get('scope'), 'https://www.googleapis.com/auth/drive.file'); assert.equal(asked.get('redirect_uri'), URL_); assert.equal(asked.get('response_type'), 'token')
assert(!(await p.evaluate(() => location.href + JSON.stringify(localStorage))).includes('tok')); assert.equal(g.of('client').length, 1)

// a second device, where the browser opens Google in the same window (as a phone may do)
const B = await device({ viewport: { width: 768, height: 1024 } }), q = await B.newPage(); await q.addInitScript(() => { window.open = () => null })
await q.goto(URL_); await btn(q, 'פתיחה מ-Google Drive').click(); await btn(q, 'התחברות ל-Google').click(); await q.getByText('continue').click()
await q.fill('#rcode', 'XXXX'); await q.fill('#code', 'mobile9'); await q.fill('#again', 'mobile9'); await fits(q, '33-new-device'); await btn(q, 'פתיחת התיקים').click(); await q.getByText('אינו מתאים').waitFor()
await q.fill('#rcode', recovery.toLowerCase()); await btn(q, 'פתיחת התיקים').click(); await q.getByRole('link', { name: /דנה/ }).click(); await q.getByRole('heading', { name: 'דנה לדוגמה' }).waitFor()

// a treatment with a picture goes from the second to the first
await btn(q, 'טיפול חדש').click(); await q.fill('#ttext', 'ניקוי עמוק'); const png = await q.evaluate(() => { const c = document.createElement('canvas'); c.width = 900; c.height = 1200; const x = c.getContext('2d'); x.fillStyle = '#d98f8f'; x.fillRect(0, 0, 900, 1200); return c.toDataURL().split(',')[1] })
const [ch] = await Promise.all([q.waitForEvent('filechooser'), btn(q, 'הוספת תמונה מתחילת הטיפול').click()]); await ch.setFiles({ name: 'p.png', mimeType: 'image/png', buffer: Buffer.from(png, 'base64') }); await q.locator('main img[src]').waitFor()
await q.goto(URL_ + '#/settings'); await synced(q); assert.equal(g.of('photo').length, 1)
// editing on the first while a change arrives: only the field that was touched is saved
await p.goto(URL_ + '#/'); await p.locator('.rows a').first().click(); await p.getByRole('link', { name: 'עריכת פרטים' }).click(); await p.fill('#phone', '050-000-0001')
await q.goto(URL_ + '#/'); await q.locator('.rows a').first().click(); await q.getByRole('link', { name: 'עריכת פרטים' }).click(); await q.fill('#notes', 'בוקר'); await btn(q, 'שמירת השינויים').click(); await q.goto(URL_ + '#/settings'); await q.waitForTimeout(2500); await synced(q)
await p.evaluate(() => dispatchEvent(new Event('online'))); await p.waitForTimeout(1000); await btn(p, 'שמירת השינויים').click(); await p.getByText('050-000-0001').waitFor(); await p.getByText('בוקר').waitFor(); await p.getByText('ניקוי עמוק').click(); await p.waitForFunction(() => [...document.querySelectorAll('main img')].some(i => i.naturalWidth === 900))
await p.goto(URL_ + '#/settings'); await p.waitForTimeout(2500); await synced(p)

// the connection expires: the save waits, and one tap sends it
g.tokens.clear(); await p.goto(URL_ + '#/'); await p.locator('.rows a').first().click(); await btn(p, 'טיפול חדש').click(); await p.fill('#ttext', 'פילינג'); await p.getByText('החיבור ל-Google Drive פג').waitFor(); await p.getByText('תיק אחד מחכה').waitFor(); await fits(p, '34-expired')
user = 'other'; await google(p, 'התחברות מחדש'); await p.getByText('חשבון Google אחר').waitFor(); user = 'may'
await google(p, 'התחברות מחדש'); assert.equal(asked.get('login_hint'), 'may@example.com'); await p.locator('.strip').waitFor({ state: 'detached' }); await p.goto(URL_ + '#/settings'); await synced(p)
// after closing and opening: the same connection goes on without a tap
await p.reload(); await p.fill('#unlock', 'peach7'); await btn(p, 'פתיחה').click(); await synced(p)
// the second device reconnects in the same window: unlock, and it goes on by itself
await btn(q, 'סנכרון עכשיו').click(); await btn(q, 'התחברות מחדש').click(); await q.getByText('continue').click(); await q.fill('#unlock', 'mobile9'); await btn(q, 'פתיחה').click(); await q.getByRole('heading', { name: 'מי אצלך עכשיו?' }).waitFor(); await q.locator('.rows a').first().click(); await q.getByText('פילינג').waitFor()
// deleting reaches Drive and the other device
await btn(q, 'מחיקת התיק').click(); await fits(q, '35-delete'); await btn(q, 'מחיקה לצמיתות').click(); await q.getByText('עדיין אין תיקים').waitFor(); await q.goto(URL_ + '#/settings'); await q.waitForTimeout(1500); await synced(q); assert.equal(g.of('client').length + g.of('photo').length, 0)
await btn(p, 'סנכרון עכשיו').click(); await p.waitForTimeout(800); await p.goto(URL_ + '#/'); await p.getByText('עדיין אין תיקים').waitFor()
await p.goto(URL_ + '#/settings'); await btn(p, 'ניתוק').click(); await p.getByRole('dialog').getByRole('button', { name: 'ניתוק' }).click(); await btn(p, 'חיבור ל-Google Drive').waitFor()

assert.deepEqual([...seen].sort(), ['accounts.google.com', new URL(URL_).host, 'www.googleapis.com'].sort()); assert.deepEqual(problems, []); await browser.close(); console.log('drive ok')
