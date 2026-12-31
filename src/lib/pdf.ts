// Draws the document on A4 pages and packs them into a PDF. Drawn as pictures, so Hebrew looks the same everywhere.
import type { Line, Point } from './types'
export interface Sheet { title: string; lines: Line[]; sig?: Point[][]; signedOn?: string; pictures?: { label: string; bytes: Uint8Array<ArrayBuffer> }[] }
const W = 1240, H = 1754, M = 90, INK = '#1d2a22'
const fonts = () => Promise.all(['400 20px Rubik', '600 20px Rubik'].map(f => document.fonts.load(f, 'אבגabc123'))).catch(() => {})

export const paint = async (sheets: Sheet[]) => {
  await fonts()
  const out: HTMLCanvasElement[] = []
  let x!: CanvasRenderingContext2D, y = 0
  const page = () => {
    const c = document.createElement('canvas'); c.width = W; c.height = H; x = c.getContext('2d')!
    x.fillStyle = '#fff'; x.fillRect(0, 0, W, H); x.direction = 'rtl'; x.textAlign = 'right'; out.push(c); y = M + 20
  }
  const room = (n: number) => { if (y + n > H - M) page() }
  const F = (bold: boolean, s = 25) => `${bold ? 600 : 400} ${s}px Rubik,Arial,sans-serif`
  const wrap = (t: string, w: number, first = w) => {
    const L: string[] = [], wide = (s: string) => x.measureText(s).width
    for (const par of t.split('\n')) {
      let l = ''; const lim = () => L.length ? w : first
      for (let q of par.split(' ')) {
        if (l && wide(l + ' ' + q) > lim()) { L.push(l); l = '' }
        if (!l && !L.length && wide(q) > first && wide(q) <= w) L.push('')
        while (wide(q) > lim() && q.length > 1) { let k = q.length; while (k > 1 && wide(q.slice(0, k)) > lim()) k--; L.push(q.slice(0, k)); q = q.slice(k) }
        l = l ? l + ' ' + q : q
      }
      L.push(l)
    }
    return L
  }
  const line = (label: string, v: string) => {
    const t = /[?:]$/.test(label) ? label : label + ':'
    x.font = F(true); const ls = wrap(t, W - 2 * M), lw = x.measureText(ls.at(-1)!).width + 12
    for (const l of ls.slice(0, -1)) { room(36); x.font = F(true); x.fillStyle = INK; x.fillText(l, W - M, y); y += 35 }
    room(40); x.font = F(true); x.fillStyle = INK; x.fillText(ls.at(-1)!, W - M, y); x.font = F(false)
    wrap(v || '____', W - 2 * M, W - 2 * M - lw).forEach((l, i) => { if (i) { y += 35; room(36) } x.font = F(false); x.fillStyle = INK; x.fillText(l, W - M - (i ? 0 : lw), y) }); y += 41
  }
  const head = (t: string) => { room(130); y += 22; x.fillStyle = '#e6ecdd'; x.fillRect(M - 16, y - 34, W - 2 * M + 32, 50); x.fillStyle = INK; x.font = '600 28px Rubik,Arial,sans-serif'; x.fillText(t, W - M, y); y += 58 }
  const table = (rows: string[][]) => {
    const cw = [.32, .3, .38].map(n => (W - 2 * M) * n); y -= 28
    rows.forEach((r, ri) => {
      x.font = F(!ri, 23); let cs = r.map((t, i) => wrap(t, cw[i] - 24))
      while (cs.some(c => c.length)) {
        let n = Math.max(...cs.map(c => c.length)), fit = Math.floor((H - M - y - 20) / 32)
        if (fit < Math.min(n, 3)) { page(); y -= 20; fit = 40 }
        n = Math.min(n, fit); const rh = n * 32 + 20; let X = W - M
        cs.forEach((c, i) => {
          x.strokeStyle = '#9aa89c'; x.lineWidth = 1.5; if (!ri) { x.fillStyle = '#e6ecdd'; x.fillRect(X - cw[i], y, cw[i], rh) }
          x.strokeRect(X - cw[i], y, cw[i], rh); x.fillStyle = INK; x.font = F(!ri, 23)
          c.slice(0, n).forEach((l, j) => x.fillText(l, X - 12, y + 32 + j * 32)); X -= cw[i]
        }); cs = cs.map(c => c.slice(n)); y += rh
      }
    }); y += 40
  }
  const signature = (sig: Point[][], on?: string) => {
    room(270); x.font = F(true); x.fillStyle = INK; x.fillText('חתימת מטופל/ת להסכמה לטיפול:', W - M, y + 90)
    if (on) { x.font = F(false, 22); x.fillText(on, W - M, y + 126) }
    const w = 520, ox = M + 40, oy = y - 6; x.strokeStyle = '#1b1b3a'; x.lineWidth = w / 170; x.lineCap = x.lineJoin = 'round'
    for (const s of sig) { x.beginPath(); s.forEach(([a, b], i) => i ? x.lineTo(ox + a * w, oy + b * w) : x.moveTo(ox + a * w, oy + b * w)); if (s.length < 2) x.lineTo(ox + s[0][0] * w + .1, oy + s[0][1] * w); x.stroke() }
    x.strokeStyle = INK; x.lineWidth = 2; x.beginPath(); x.moveTo(ox, y + 176); x.lineTo(ox + w, y + 176); x.stroke(); y += 230
  }
  const pictures = async (list: NonNullable<Sheet['pictures']>) => {
    const w = (W - 2 * M - 40) / 2
    for (let i = 0; i < list.length; i += 2) {
      const row = await Promise.all(list.slice(i, i + 2).map(async p => ({ label: p.label, img: await createImageBitmap(new Blob([p.bytes], { type: 'image/jpeg' })) })))
      const size = row.map(({ img }) => { const k = Math.min(w / img.width, 640 / img.height); return [img.width * k, img.height * k] }), h = Math.max(...size.map(s => s[1]))
      room(h + 70)
      row.forEach(({ label, img }, j) => { const right = W - M - j * (w + 40); x.font = F(true, 23); x.fillStyle = INK; x.fillText(label, right, y); x.drawImage(img, right - size[j][0], y + 16, ...(size[j] as [number, number])); img.close() })
      y += h + 70
    }
  }
  for (const s of sheets) {
    page(); x.fillStyle = INK; x.font = '600 46px Rubik,Arial,sans-serif'; x.fillText(s.title, W - M, y + 16); y += 56
    for (const l of s.lines) 'h' in l ? head(l.h) : 'table' in l ? table(l.table) : line(l.t, l.v)
    if (s.pictures?.length) { y += 20; await pictures(s.pictures) }
    if (s.sig) signature(s.sig, s.signedOn)
  }
  out.forEach((c, i) => { const z = c.getContext('2d')!; z.font = F(false, 20); z.fillStyle = '#4b564f'; z.textAlign = 'center'; z.fillText(`עמוד ${i + 1} מתוך ${out.length}`, W / 2, H - 38) })
  return out
}

export const pdf = async (sheets: Sheet[]) => {
  const pages = await paint(sheets), enc = new TextEncoder(), parts: Uint8Array<ArrayBuffer>[] = [], off: number[] = []
  let len = 0
  const put = (d: string | Uint8Array<ArrayBuffer>) => { const b = typeof d === 'string' ? enc.encode(d) : d; parts.push(b); len += b.length }
  const obj = (n: number, f: () => void) => { off[n] = len; put(n + ' 0 obj\n'); f(); put('\nendobj\n') }
  put('%PDF-1.4\n'); obj(1, () => put('<</Type/Catalog/Pages 2 0 R>>'))
  obj(2, () => put(`<</Type/Pages/Count ${pages.length}/Kids[${pages.map((_, i) => 3 + i * 3 + ' 0 R').join(' ')}]>>`))
  pages.forEach((c, i) => {
    const n = 3 + i * 3, j = Uint8Array.from(atob(c.toDataURL('image/jpeg', .88).split(',')[1]), q => q.charCodeAt(0)), s = 'q 595 0 0 842 0 0 cm /I Do Q'
    obj(n, () => put(`<</Type/Page/Parent 2 0 R/MediaBox[0 0 595 842]/Resources<</XObject<</I ${n + 1} 0 R>>>>/Contents ${n + 2} 0 R>>`))
    obj(n + 1, () => { put(`<</Type/XObject/Subtype/Image/Width ${c.width}/Height ${c.height}/ColorSpace/DeviceRGB/BitsPerComponent 8/Filter/DCTDecode/Length ${j.length}>>stream\n`); put(j); put('\nendstream') })
    obj(n + 2, () => put(`<</Length ${s.length}>>stream\n${s}\nendstream`))
  })
  const at = len, total = 3 + pages.length * 3
  put(`xref\n0 ${total}\n0000000000 65535 f \n${Array.from({ length: total - 1 }, (_, i) => String(off[i + 1]).padStart(10, '0') + ' 00000 n \n').join('')}trailer\n<</Size ${total}/Root 1 0 R>>\nstartxref\n${at}\n%%EOF`)
  return new Blob(parts, { type: 'application/pdf' })
}

/** On phones and tablets opens the system share sheet (Files, Drive, WhatsApp), elsewhere downloads. False when cancelled. */
export const deliver = async (blob: Blob, name: string) => {
  const file = new File([blob], name, { type: blob.type })
  if (matchMedia('(pointer: coarse)').matches && navigator.canShare?.({ files: [file] })) {
    try { await navigator.share({ files: [file] }); return true } catch (e) { if ((e as Error).name === 'AbortError') return false }
  }
  const a = document.createElement('a'), url = URL.createObjectURL(blob)
  a.href = url; a.download = name; document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 60_000)
  return true
}
