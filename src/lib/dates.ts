const p = (x: number) => String(x).padStart(2, '0')
export const today = (d = new Date()) => `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`
export const nice = (s: string) => { const [d, t] = s.split('T'); return d.split('-').reverse().join('.') + (t ? ' בשעה ' + t : '') }
export const day = (ms: number) => nice(today(new Date(ms)))
export const stamp = (ms: number) => { const d = new Date(ms); return `${day(ms)}, ${p(d.getHours())}:${p(d.getMinutes())}` }
export const age = (birth: string, at = new Date()) => {
  if (!birth) return null
  const [y, m, d] = birth.split('-').map(Number)
  const n = at.getFullYear() - y - (at.getMonth() + 1 < m || (at.getMonth() + 1 === m && at.getDate() < d) ? 1 : 0)
  return n >= 0 ? n : null
}
export const DAY = 86_400_000
