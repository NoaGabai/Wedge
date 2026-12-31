import { readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { join, relative } from 'node:path'
import { defineConfig, type Plugin } from 'vite'
import react from '@vitejs/plugin-react'
import { viteSingleFile } from 'vite-plugin-singlefile'

// The page may talk only to its own address and to Google Drive's file service, where client data arrives encrypted. No outside script may run.
const csp = (single: boolean): Plugin => ({
  name: 'csp', apply: 'build',
  transformIndexHtml: { order: 'post', handler: html => ({ html: single ? html.replace(/<link rel="(manifest|icon|apple-touch-icon)"[^>]*>\n?/g, '') : html, tags: [{ tag: 'meta', injectTo: 'head-prepend', attrs: { 'http-equiv': 'Content-Security-Policy', content: single
    ? "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; font-src data:; img-src data: blob:; base-uri 'none'; form-action 'none'"
    : "default-src 'self'; connect-src 'self' https://www.googleapis.com; style-src 'self' 'unsafe-inline'; font-src 'self' data:; img-src 'self' data: blob:; object-src 'none'; base-uri 'none'; form-action 'none'" } }] }) },
})
// Lists every built file for the service worker, so the app opens with no network.
const offline = (): Plugin => ({
  name: 'offline', apply: 'build',
  closeBundle() {
    const walk = (d: string): string[] => readdirSync(d).flatMap(f => statSync(join(d, f)).isDirectory() ? walk(join(d, f)) : [join(d, f)])
    const files = walk('dist').filter(f => !f.endsWith('sw.js')).sort(), hash = createHash('sha256')
    files.forEach(f => hash.update(f).update(readFileSync(f)))
    const list = ['./', ...files.map(f => './' + relative('dist', f)).filter(f => f !== './index.html')]
    writeFileSync('dist/sw.js', readFileSync('src/sw.js', 'utf8').replace('__VERSION__', hash.digest('hex').slice(0, 12)).replace('__FILES__', JSON.stringify(list)))
  },
})
export default defineConfig(({ mode }) => ({
  base: './',
  plugins: mode === 'single' ? [react(), viteSingleFile(), csp(true)] : [react(), csp(false), offline()],
  build: mode === 'single' ? { outDir: 'dist-single', copyPublicDir: false } : {},
}))
