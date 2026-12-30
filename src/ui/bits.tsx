import { useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from 'react'
import { getState, subscribe } from '../lib/store'
import type { Line, Point } from '../lib/types'

export const useStore = () => useSyncExternalStore(subscribe, getState)
export const useRoute = () => useSyncExternalStore(f => { addEventListener('hashchange', f); return () => removeEventListener('hashchange', f) }, () => location.hash.replace(/^#\/?/, ''))
export const go = (to: string, replace = false) => { if (replace) location.replace('#/' + to); else location.hash = '/' + to }

/** Runs async work once at a time and shows what went wrong. */
export const useBusy = () => {
  const [busy, setBusy] = useState(false), [error, setError] = useState('')
  const run = async (f: () => Promise<string | void>) => {
    if (busy) return
    setBusy(true); setError('')
    try { setError((await f()) || '') } catch (e) { console.error(e); setError('הפעולה לא הושלמה. אפשר לנסות שוב.') } finally { setBusy(false) }
  }
  return { busy, error, setError, run }
}
export const Problem = ({ children }: { children: ReactNode }) => <p role="alert" className="alert">{children}</p>

export const Field = ({ id, label, hint, error, children }: { id: string; label: string; hint?: string; error?: string; children: ReactNode }) =>
  <div className="field"><label htmlFor={id}>{label}</label>{children}{hint && <p className="small mute" id={id + '-hint'}>{hint}</p>}{error && <p className="small alert" role="alert" id={id + '-error'}>{error}</p>}</div>

export const Confirm = ({ title, action, bad, onYes, onClose, children }: { title: string; action: string; bad?: boolean; onYes: () => Promise<string | void>; onClose: () => void; children: ReactNode }) => {
  const ref = useRef<HTMLDialogElement>(null), { busy, error, run } = useBusy()
  useEffect(() => { ref.current?.showModal() }, [])
  return <dialog ref={ref} onClose={onClose} onCancel={e => { if (busy) e.preventDefault() }} aria-labelledby="dlg">
    <h2 id="dlg">{title}</h2>{children}{error && <Problem>{error}</Problem>}
    <div className="row"><button className={'b ' + (bad ? 'bad' : 'main')} disabled={busy} onClick={() => run(async () => { const e = await onYes(); if (e) return e; onClose() })}>{busy ? 'רגע…' : action}</button>
      <button className="b" disabled={busy} onClick={() => ref.current?.close()}>ביטול</button></div>
  </dialog>
}

const path = (s: Point[]) => 'M' + s.map(p => p.join(' ')).join('L') + (s.length < 2 ? `l.0001 0` : '')
export const Signature = ({ sig, onChange }: { sig: Point[][]; onChange?: (s: Point[][]) => void }) => {
  const [live, setLive] = useState<Point[] | null>(null), pts = useRef<Point[] | null>(null)
  const at = (e: React.PointerEvent<SVGSVGElement>): Point => {
    const r = e.currentTarget.getBoundingClientRect(), n = (v: number, max: number) => Math.round(Math.min(max, Math.max(0, v)) * 1e4) / 1e4
    return [n((e.clientX - r.left) / r.width, 1), n((e.clientY - r.top) / r.width, .3)]
  }
  const end = () => { if (pts.current) { onChange!([...sig, pts.current]); pts.current = null; setLive(null) } }
  const pad = onChange && {
    onPointerDown: (e: React.PointerEvent<SVGSVGElement>) => { if (!e.isPrimary || e.button) return; e.currentTarget.setPointerCapture(e.pointerId); pts.current = [at(e)]; setLive(pts.current) },
    onPointerMove: (e: React.PointerEvent<SVGSVGElement>) => { if (pts.current && e.isPrimary) { pts.current = [...pts.current, at(e)]; setLive(pts.current) } },
    onPointerUp: end, onPointerCancel: end,
  }
  return <svg className={'sig ' + (pad ? 'pad' : 'done')} viewBox="0 0 1 .3" role="img" aria-label={pad ? 'אזור חתימה באצבע' : 'חתימה'} {...pad}>{[...sig, ...(live ? [live] : [])].map((s, i) => <path key={i} d={path(s)} />)}</svg>
}

export const Doc = ({ lines }: { lines: Line[] }) => {
  const parts: ReactNode[] = []; let dl: ReactNode[] = []
  const flush = (k: number) => { if (dl.length) parts.push(<dl key={'d' + k}>{dl}</dl>); dl = [] }
  lines.forEach((l, i) => {
    if ('t' in l) dl.push(<div key={i}><dt>{l.t}</dt><dd className="pre">{l.v || 'לא מולא'}</dd></div>)
    else { flush(i); parts.push('h' in l ? <h2 key={i}>{l.h}</h2> : l.table.length < 2 ? <p key={i}>לא מולאה.</p> :
      <table key={i} className="stack"><thead><tr>{l.table[0].map(c => <th key={c}>{c}</th>)}</tr></thead><tbody>{l.table.slice(1).map((r, j) => <tr key={j}>{r.map((c, k) => <td key={k} data-l={l.table[0][k]}>{c}</td>)}</tr>)}</tbody></table>) }
  })
  flush(-1)
  return <div className="doc">{parts}</div>
}
