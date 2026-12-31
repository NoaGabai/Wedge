// The one-file version, opened straight from disk: saves, survives closing, draws a PDF.
import { chromium } from 'playwright'
import assert from 'node:assert/strict'
import { resolve } from 'node:path'
const c = await chromium.launchPersistentContext('/tmp/wedge-single-' + Date.now(), process.env.CHROME ? { executablePath: process.env.CHROME } : {}), p = await c.newPage(), bad = []
c.setDefaultTimeout(8000); p.on('pageerror', e => bad.push(String(e))); p.on('console', m => m.type() === 'error' && bad.push(m.text()))
const url = 'file://' + resolve('dist-single/index.html'), b = n => p.getByRole('button', { name: n, exact: true })
await p.goto(url); await b('התחלה חדשה').click(); await p.fill('#code', 'peach7'); await p.fill('#again', 'peach7'); await b('המשך').click(); await p.getByRole('checkbox').check(); await p.getByRole('button', { name: 'פתיחת וואדג׳' }).click()
await p.getByRole('link', { name: 'תיק חדש' }).click(); await p.fill('#name', 'דנה לדוגמה'); await b('שמירה, האבחון אחר כך').click(); await p.getByRole('heading', { name: 'דנה לדוגמה' }).waitFor()
const [d] = await Promise.all([p.waitForEvent('download'), b('שמירת התיק כ-PDF').click()]); assert(d.suggestedFilename().endsWith('.pdf'))
await p.waitForTimeout(500); await p.reload(); await p.fill('#unlock', 'peach7'); await b('פתיחה').click(); await p.getByRole('heading', { name: 'דנה לדוגמה' }).waitFor()
assert.deepEqual(bad, []); await c.close(); console.log('single ok')
