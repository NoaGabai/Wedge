// Walks through the built app in a real browser, with fictional people. Needs: npm run build && npm run preview
import { chromium } from 'playwright'
import { mkdirSync, statSync } from 'node:fs'
import assert from 'node:assert/strict'
const URL_ = process.env.URL_ ?? 'http://localhost:4173/', OUT = process.env.OUT ?? '/tmp/wedge-shots'
mkdirSync(OUT, { recursive: true })
const browser = await chromium.launch({ args: ['--lang=he'], ...(process.env.CHROME && { executablePath: process.env.CHROME }) })
const DEFAULT_WAIT = 8000
const problems = [], outside = []
const device = async (o = {}) => {
  const c = await browser.newContext({ locale: 'he-IL', viewport: { width: 768, height: 1024 }, acceptDownloads: true, ...o })
  c.setDefaultTimeout(DEFAULT_WAIT)
  c.on('request', r => { if (!r.url().startsWith(URL_) && !/^(blob|data):/.test(r.url())) outside.push(r.url()) })
  c.on('page', p => { p.on('pageerror', e => problems.push(String(e))); p.on('console', m => { if (m.type() === 'error') problems.push(m.text()) }) })
  return c
}
const SIZES = { phone: [375, 740], tablet: [768, 1024], desktop: [1280, 800], wide: [1920, 1080] }
const shoot = async (p, name, sizes = Object.keys(SIZES)) => {
  for (const s of sizes) for (const scheme of ['light', 'dark']) {
    await p.setViewportSize({ width: SIZES[s][0], height: SIZES[s][1] }); await p.emulateMedia({ colorScheme: scheme })
    const over = await p.evaluate(() => document.documentElement.scrollWidth - innerWidth); assert(over <= 0, `${name} ${s}: ${over}px sideways`)
    const small = await p.evaluate(() => [...document.querySelectorAll('button,input,select,textarea,nav a,.b,.rows a')].filter(e => (e.offsetParent || getComputedStyle(e).position === 'fixed') && !e.closest('label.check')).map(e => [e.innerText || e.id, e.getBoundingClientRect().height]).filter(x => x[1] < 44))
    assert.deepEqual(small, [], `${name} ${s}: small targets`)
    await p.screenshot({ path: `${OUT}/${name}-${s}-${scheme}.png`, fullPage: true })
  }
  await p.setViewportSize({ width: 768, height: 1024 }); await p.emulateMedia({ colorScheme: 'light' })
}
const btn = (p, name) => p.getByRole('button', { name, exact: true })
const answer = (p, k, o) => p.locator(`#q_${k}`).getByRole('button', { name: o, exact: true }).click()
const scribble = async p => { const s = p.locator('.sig.pad'); await s.scrollIntoViewIfNeeded(); const b = await s.boundingBox(); await p.mouse.move(b.x + 60, b.y + 60); await p.mouse.down(); for (let i = 0; i < 30; i++) await p.mouse.move(b.x + 60 + i * 8, b.y + 60 + Math.sin(i) * 30); await p.mouse.up() }

const A = await device(), p = await A.newPage()
await p.goto(URL_); await shoot(p, '01-first', ['phone', 'desktop'])
await btn(p, 'התחלה חדשה').click(); await p.fill('#therapist', 'מטפלת לדוגמה'); await p.fill('#code', '123456'); await p.fill('#again', '123456'); await btn(p, 'המשך').click()
await p.getByText('קל מדי').waitFor(); await p.fill('#code', 'peach7'); await p.fill('#again', 'peach7'); await shoot(p, '02-setup', ['phone']); await btn(p, 'המשך').click()
const recovery = await p.locator('.code').innerText(); await shoot(p, '03-recovery', ['phone'])
await p.getByRole('checkbox').check(); await p.getByRole('button', { name: 'פתיחת וואדג׳' }).click()
await p.getByText('עדיין אין תיקים').waitFor(); await shoot(p, '04-empty', ['phone', 'desktop'])

const people = [['נועם לדוגמה', '052-000-0003', '2011-03-02', ''], ['רון בדיקה', '052-000-0002', '', ''], ['דנה לדוגמה', '050-000-0001', '1990-05-01', 'אלרגיה לאספירין']]
for (const [n, t, b, al] of people) { await p.getByRole('link', { name: 'תיק חדש' }).click(); if (n === 'רון בדיקה') { await btn(p, 'שמירה ומעבר לאבחון עור').click(); await p.getByText('צריך למלא שם').waitFor() }
  await p.fill('#name', n); await p.fill('#phone', t); if (b) await p.fill('#birth', b); await p.fill('#alerts', al); if (al) await shoot(p, '05-client-form', ['phone']); await btn(p, 'שמירה, האבחון אחר כך').click(); await p.getByRole('heading', { name: n }).waitFor(); await p.getByText('עדיין אין אבחונים בתיק').waitFor(); await p.getByRole('link', { name: 'חזרה ללקוחות' }).click() }
await p.fill('#search', '0500000001'); assert.equal(await p.locator('.rows > li').count(), 1)
await p.getByRole('link', { name: /דנה/ }).click(); await btn(p, 'אבחון חדש').click()

// first assessment
assert.equal(await p.inputValue('#q_client'), 'דנה לדוגמה'); assert.equal(await p.inputValue('#q_therapist'), 'מטפלת לדוגמה'); assert(Number(await p.inputValue('#q_age')) >= 36)
for (const k of ['heal', 'irrit', 'preg', 'birth', 'fert', 'diab', 'heart', 'pace', 'bp', 'thyroid', 'viral', 'metal', 'teeth', 'other']) await answer(p, k, 'לא')
await answer(p, 'allergy', 'כן'); await p.fill('#q_allergy_x', 'בושם'); await shoot(p, '06-form-health')
await p.waitForFunction(() => document.querySelector('.foot [role=status]').textContent.includes('שמורה'))
// closing in the middle: the draft must be there
await p.reload(); await p.fill('#unlock', 'wrong1'); await btn(p, 'פתיחה').click(); await p.getByText('הקוד שגוי').waitFor(); await shoot(p, '07-unlock', ['phone', 'desktop'])
await p.fill('#unlock', 'peach7'); await btn(p, 'פתיחה').click(); assert.equal(await p.inputValue('#q_allergy_x'), 'בושם')
const step = n => p.locator('.steps a').nth(n - 1).click()
await step(3); await answer(p, 'comed', 'יש'); await answer(p, 'tone', 'לא אחיד'); await answer(p, 'type', 'עור שמן'); await answer(p, 'type', 'עור מעורב'); await answer(p, 'type', 'עור יבש')
assert.equal(await p.locator('#q_type [aria-pressed=true]').count(), 2); await shoot(p, '08-form-diagnosis', ['phone', 'tablet'])
await step(4); await p.getByText('למה: בושם').waitFor(); await p.fill('#q_goal', 'הרגעת העור והפחתת קומדונים'); await p.fill('#p_0_a', 'ניקוי עמוק'); await btn(p, 'הוספת שלב').click(); await p.fill('#p_1_a', 'מסכה'); await btn(p, 'העברת שלב 2 למעלה').click()
assert.equal(await p.inputValue('#p_0_a'), 'מסכה'); await btn(p, 'העברת שלב 2 למעלה').click(); await p.fill('#p_1_b', 'מסכה מרגיעה'); await p.fill('#p_0_b', 'ג׳ל ניקוי'); await shoot(p, '09-form-plan', ['phone', 'tablet'])
await step(5); assert(await btn(p, 'שמירה ונעילה').isDisabled()); await btn(p, 'היסטוריה').count(); await scribble(p); await btn(p, 'ניקוי החתימה').waitFor()
// an answer changed after signing clears the signature
await step(4); await p.fill('#q_home', 'קרם לחות בערב'); await step(5); assert(await btn(p, 'שמירה ונעילה').isDisabled()); await scribble(p); await btn(p, 'לחתימה').click(); assert(await p.locator('.sig.pad').evaluate(e => e.getBoundingClientRect().top < innerHeight)); await shoot(p, '10-form-sign', ['phone', 'tablet'])
await btn(p, 'שמירה ונעילה').click(); await p.getByText('נחתם ונעול').waitFor(); await shoot(p, '11-signed', ['phone', 'desktop'])
const signed = await p.locator('.doc').innerText()
const [d] = await Promise.all([p.waitForEvent('download'), btn(p, 'שמירה כ-PDF').click()]); await d.saveAs(OUT + '/assessment.pdf'); assert(statSync(OUT + '/assessment.pdf').size > 50_000)

// second assessment
await p.getByRole('link', { name: /חזרה לתיק/ }).click(); await btn(p, 'אבחון חדש').click(); assert.equal(await p.inputValue('#q_allergy_x'), 'בושם')
await step(3); await answer(p, 'comed', 'אין'); await p.getByText('באבחון הקודם: יש', { exact: true }).waitFor(); await step(5); await scribble(p); assert(await btn(p, 'שמירה ונעילה').isDisabled())
await p.getByRole('checkbox').check(); assert(await btn(p, 'שמירה ונעילה').isDisabled()); await scribble(p); await btn(p, 'שמירה ונעילה').click(); await p.getByText('נחתם ונעול').waitFor()
await p.getByRole('link', { name: 'השוואה לאבחון קודם' }).click(); await p.getByRole('rowheader', { name: 'קומדונים', exact: true }).waitFor(); await shoot(p, '12-compare', ['phone', 'desktop'])
await p.getByRole('link', { name: 'חזרה לאבחון' }).click(); await p.getByRole('link', { name: /חזרה לתיק/ }).click(); await shoot(p, '13-client')
await p.locator('.rows a').nth(1).click(); await p.getByText('נחתם ונעול').waitFor(); assert.equal(await p.locator('.doc').innerText(), signed)
await btn(p, 'תיקון').click(); await step(1); await p.fill('#q_allergy_x', 'ניקל'); await step(5); await scribble(p); await btn(p, 'שמירה ונעילה').click(); await p.getByText('זו גרסה מתוקנת').waitFor()

// a minor
await p.goto(URL_ + '#/'); await p.fill('#search', 'נועם'); await p.getByRole('link', { name: /נועם/ }).click(); await btn(p, 'אבחון חדש').click(); await p.getByLabel('התקבל אישור הורה').check(); await p.goto(URL_ + '#/'); await p.fill('#search', ''); await p.getByRole('link', { name: 'המשך האבחון של נועם לדוגמה' }).waitFor(); await shoot(p, '14-list')

// a new client straight into an assessment, which can be left and continued later
await p.goto(URL_ + '#/new'); await p.fill('#name', 'גל המשך'); await btn(p, 'שמירה ומעבר לאבחון עור').click(); assert.equal(await p.inputValue('#q_client'), 'גל המשך')
await p.goto(URL_ + '#/'); await p.getByRole('link', { name: 'המשך האבחון של גל המשך' }).waitFor(); await p.fill('#search', 'גל'); await p.locator('.rows a').first().click(); await btn(p, 'המשך האבחון הפתוח').waitFor()
await btn(p, 'מחיקת התיק').click(); await btn(p, 'מחיקה לצמיתות').click(); await p.getByRole('heading', { name: 'מי אצלך עכשיו?' }).waitFor()

// treatment pictures, drawn here: no real person
const drawn = (w, h, color) => p.evaluate(async ([w, h, color]) => { const c = document.createElement('canvas'); c.width = w; c.height = h; const x = c.getContext('2d'); x.fillStyle = color; x.fillRect(0, 0, w, h); x.fillStyle = '#5b3a2e'; x.beginPath(); x.ellipse(w / 2, h / 2, w / 4, h / 3, 0, 0, 7); x.fill(); return c.toDataURL('image/png').split(',')[1] }, [w, h, color]).then(b => ({ name: 'p.png', mimeType: 'image/png', buffer: Buffer.from(b, 'base64') }))
const pick = async (label, ...files) => { const [ch] = await Promise.all([p.waitForEvent('filechooser'), btn(p, label).click()]); await ch.setFiles(files) }
const loaded = n => p.waitForFunction(n => { const i = [...document.querySelectorAll('main img[alt]')]; return i.length === n && i.every(x => x.complete && x.naturalWidth) }, n)
await p.goto(URL_ + '#/'); await p.fill('#search', 'דנה'); await p.locator('.rows a').first().click(); const home = p.url()
await pick('הוספת תמונת פרופיל', await drawn(900, 1200, '#d9a58f')); await btn(p, 'החלפת התמונה').waitFor(); await loaded(1)
await btn(p, 'טיפול חדש').click(); await shoot(p, '18-treatment-empty', ['phone', 'desktop'])
await p.fill('#tdate', new Date(Date.now() - 14 * 864e5).toISOString().slice(0, 10)); await p.fill('#ttext', 'ניקוי עמוק ומסכה מרגיעה')
await pick('הוספת תמונה מתחילת הטיפול', await drawn(3000, 4000, '#d98f8f'), await drawn(4000, 3000, '#d9998f')); await loaded(2)
await pick('הוספת תמונה מסוף הטיפול', await drawn(3000, 4000, '#e0b7a0')); await loaded(3)
assert.equal(await p.locator('.after select').inputValue(), 'week'); assert.equal(await p.locator('.after input').inputValue(), '2')
await pick('הוספת תמונת מעקב', await drawn(3000, 4000, '#e8c9b5')); await loaded(4); await p.getByText('אחרי שבועיים').waitFor()
await p.locator('.after input').fill('1'); await p.locator('.after select').selectOption('month'); await pick('הוספת תמונת מעקב', await drawn(3000, 4000, '#efd6c5')); await loaded(5); await p.getByText('אחרי חודש').waitFor()
assert.equal(Math.max(...await p.locator('main img').evaluateAll(l => l.flatMap(i => [i.naturalWidth, i.naturalHeight]))), 1600)
await shoot(p, '19-treatment')
await p.locator('.shots button').nth(4).click(); await p.locator('dialog .after input').fill('6'); await p.locator('dialog .after select').selectOption('week'); await p.screenshot({ path: OUT + '/20-large.png' }); await btn(p, 'סגירה').click(); await p.locator('dialog').waitFor({ state: 'detached' }); await p.getByText('אחרי 6 שבועות').waitFor()
await p.locator('.shots button').nth(1).click(); await btn(p, 'מחיקת התמונה').click(); await btn(p, 'מחיקה').click(); await loaded(4)
await pick('הוספת תמונה מסוף הטיפול', { name: 'x.heic', mimeType: 'image/heic', buffer: Buffer.from('not a picture') }); await p.getByText('לא הצליח לקרוא').waitFor()
await p.setViewportSize({ width: 375, height: 740 }); const big = await p.addStyleTag({ content: 'html{font-size:200%}' }); assert(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth)); await p.screenshot({ path: OUT + '/21-treatment-large.png', fullPage: true }); await big.evaluate(e => e.remove()); await p.setViewportSize({ width: 768, height: 1024 })
await p.goto(home); await loaded(1); await p.getByText('4 תמונות').waitFor(); await shoot(p, '22-client-photos')
const [pd] = await Promise.all([p.waitForEvent('download'), btn(p, 'שמירת התיק כ-PDF').click()]); await pd.saveAs(OUT + '/client.pdf')

// one window at a time
const p2 = await A.newPage(); await p2.goto(URL_); await p2.getByText('פתוחה בחלון אחר').waitFor(); await p2.close()

// backup file to a second device, on a phone
await p.goto(URL_ + '#/settings'); await btn(p, 'שמירת קובץ גיבוי').waitFor(); await shoot(p, '15-settings')
const [f] = await Promise.all([p.waitForEvent('download'), btn(p, 'שמירת קובץ גיבוי').click()]); await f.saveAs(OUT + '/' + f.suggestedFilename())
const B = await device({ viewport: { width: 375, height: 740 }, hasTouch: true, isMobile: true }), q = await B.newPage()
await q.goto(URL_); await btn(q, 'שחזור מקובץ גיבוי').tap(); await q.setInputFiles('#bfile', OUT + '/' + f.suggestedFilename()); await q.fill('#bcode', 'XXXX'); await btn(q, 'המשך').tap(); await q.getByText('אינו מתאים').waitFor()
await q.fill('#bcode', recovery.toLowerCase().replaceAll('-', '')); await btn(q, 'המשך').tap(); await q.getByText('3 תיקים').waitFor(); await q.fill('#code', 'mobile9'); await q.fill('#again', 'mobile9'); await btn(q, 'שחזור ופתיחה').tap(); await q.getByRole('link', { name: /דנה/ }).tap(); assert.equal(await q.locator('.rows').first().locator('li').count(), 3)

// offline
await q.waitForFunction(async () => (await navigator.serviceWorker.getRegistration())?.active); await q.reload(); await B.setOffline(true); await q.reload(); await q.fill('#unlock', 'mobile9'); await btn(q, 'פתיחה').tap(); await q.getByRole('heading', { name: 'דנה לדוגמה' }).waitFor()
// delete a client, then an older copy brings back the others only
await btn(q, 'מחיקת התיק').tap(); await q.screenshot({ path: OUT + '/16-delete.png' }); await btn(q, 'מחיקה לצמיתות').tap(); await q.getByRole('heading', { name: 'מי אצלך עכשיו?' }).waitFor(); assert.equal(await q.locator('.rows > li').count(), 2)
await q.goto(URL_ + '#/settings'); await q.getByRole('button', { name: /שחזור העותק/ }).first().tap(); await q.getByRole('dialog').getByRole('button', { name: 'שחזור', exact: true }).tap(); await q.getByRole('dialog').waitFor({ state: 'detached' }); await q.goto(URL_ + '#/'); await q.locator('.rows > li').first().waitFor(); assert.equal(await q.locator('.rows > li').count(), 2)
// text at 200% on a phone
await p.goto(URL_ + '#/'); await p.locator('.rows a').first().waitFor()
await p.setViewportSize({ width: 375, height: 740 }); await p.addStyleTag({ content: 'html{font-size:200%}' }); const file = (await p.locator('.rows a').first().getAttribute('href') ?? '').slice(2); for (const [i, r] of ['', 'settings', file, file + '/edit'].entries()) { await p.evaluate(r => { location.hash = '/' + r }, r); await p.waitForTimeout(150); assert(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth && [...document.querySelectorAll('.bar a, .bar button')].every(e => { const b = e.getBoundingClientRect(); return b.left >= 0 && b.right <= innerWidth }))); await p.screenshot({ path: `${OUT}/17-large-${i}.png` }) }
// 200% zoom
await p.setViewportSize({ width: 384, height: 512 }); for (const r of ['', 'settings']) { await p.goto(URL_ + '#/' + r); assert(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth)) }

assert.deepEqual(outside, []); assert.deepEqual(problems, []); await browser.close(); console.log('ok')
