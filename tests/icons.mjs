// Draws the PNG icons from public/icon.svg. Run after the logo changes: node tests/icons.mjs
import { readFileSync } from 'node:fs'
import { chromium } from 'playwright'
const b = await chromium.launch(process.env.CHROME ? { executablePath: process.env.CHROME } : {}), svg = readFileSync('public/icon.svg', 'utf8')
for (const s of [180, 192, 512]) { const p = await b.newPage({ viewport: { width: s, height: s } }); await p.setContent(`<style>body{margin:0}svg{display:block;width:${s}px;height:${s}px}</style>${svg}`); await p.screenshot({ path: `public/icon-${s}.png` }) }
await b.close()
