// Data entered in an older build must be there after the new build takes over the same address. Usage: node tests/upgrade.mjs <old dist> <new dist>
import { chromium } from 'playwright'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { readFileSync, existsSync } from 'node:fs'
import { join, extname } from 'node:path'
let dir = process.argv[2]
const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.webmanifest': 'application/manifest+json', '.svg': 'image/svg+xml', '.png': 'image/png', '.woff2': 'font/woff2' }
const server = createServer((q, r) => { const u = new URL(q.url, 'http://x').pathname, f = join(dir, u === '/' ? 'index.html' : u); if (!existsSync(f)) { r.writeHead(404); return r.end() } r.writeHead(200, { 'content-type': types[extname(f)] ?? 'application/octet-stream', 'cache-control': 'no-cache' }); r.end(readFileSync(f)) }).listen(4199)
const b = await chromium.launch(process.env.CHROME ? { executablePath: process.env.CHROME } : {}), c = await b.newContext(), p = await c.newPage(), btn = n => p.getByRole('button', { name: n, exact: true }), url = 'http://localhost:4199/'
c.setDefaultTimeout(10000)
await p.goto(url); await btn('התחלה חדשה').click(); await p.fill('#code', 'peach7'); await p.fill('#again', 'peach7'); await btn('המשך').click(); await p.getByRole('checkbox').check(); await p.getByRole('button', { name: 'פתיחת וואדג׳' }).click()
await p.getByRole('link', { name: 'תיק חדש' }).click(); await p.fill('#name', 'דנה לדוגמה'); await p.fill('#alerts', 'אלרגיה'); await p.locator('#later').or(btn('פתיחת התיק')).click(); await btn('אבחון חדש').click(); await p.locator('#q_allergy').getByRole('button', { name: 'כן', exact: true }).click(); await p.fill('#q_allergy_x', 'בושם'); await p.waitForTimeout(1500)
await p.waitForFunction(async () => (await navigator.serviceWorker.getRegistration())?.active)
dir = process.argv[3]
const unlock = async () => { await p.fill('#unlock', 'peach7'); await btn('פתיחה').click() }
await p.goto(url + '#/'); await p.reload(); await p.getByText('יש גרסה חדשה').waitFor(); await Promise.all([p.waitForEvent('load'), btn('עדכון').click()]); await unlock()
await p.locator('.rows a').first().click(); await btn('טיפול חדש').waitFor(); await p.getByRole('heading', { name: 'אזהרות ורגישויות' }).waitFor()
await btn('המשך האבחון הפתוח').click(); assert.equal(await p.inputValue('#q_allergy_x'), 'בושם')
console.log('upgrade ok'); await b.close(); server.close()
