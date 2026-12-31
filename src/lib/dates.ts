import type { Unit } from './types'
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
const UNITS: Record<Unit, [string, string, string, number]> = { day: ['יום', 'יומיים', 'ימים', 1], week: ['שבוע', 'שבועיים', 'שבועות', 7], month: ['חודש', 'חודשיים', 'חודשים', 30.4] }
export const span = ({ n, unit }: { n: number; unit: Unit }) => n === 1 ? UNITS[unit][0] : n === 2 ? UNITS[unit][1] : `${n} ${UNITS[unit][2]}`
export const spanDays = ({ n, unit }: { n: number; unit: Unit }) => n * UNITS[unit][3]
/** How long after `date` it is now, in the largest unit that fits. */
export const since = (date: string, now = new Date()): { n: number; unit: Unit } => {
  const days = Math.max(1, Math.round((Date.parse(today(now)) - Date.parse(date)) / DAY) || 1)
  return days < 7 ? { n: days, unit: 'day' } : days < 60 ? { n: Math.round(days / 7), unit: 'week' } : { n: Math.round(days / 30.4), unit: 'month' }
}
