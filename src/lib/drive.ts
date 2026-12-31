// The only file that talks to Google: signing in, and the encrypted files that this app made in the user's own Drive.
// No Google script is loaded into the page. Signing in opens Google's own page, which comes back here with a token for about an hour.
import type { Bytes, Sealed } from './crypto'
import { GOOGLE_CLIENT_ID } from './config'

const SCOPE = 'https://www.googleapis.com/auth/drive.file' // only files that this app created
const API = 'https://www.googleapis.com/drive/v3/', UPLOAD = 'https://www.googleapis.com/upload/drive/v3/files'

export type Why = 'offline' | 'reconnect' | 'full' | 'busy' | 'missing' | 'refused'
export class DriveError extends Error { constructor(public why: Why, detail = '') { super(`${why} ${detail}`) } }

// ---- signing in
export interface Token { value: string; until: number }
let token: Token | undefined
export const setToken = (t: Token | undefined) => { token = t }
let fresh = false
/** The app still has to finish what was started before Google opened in this window. */
export const isFresh = () => fresh && !!getToken()
/** True once, after Google came back in this same window and the app still has to finish connecting. */
export const takeFresh = () => { const f = fresh && !!getToken(); fresh = false; return f }
export const getToken = () => token && token.until > Date.now() ? token : undefined

const CHANNEL = 'wedge-google', WAITING = 'wedge-google-state'
type Answer = { state: string; token?: Token; error?: 'denied' | 'scope' }
const parse = (hash: string): Answer => {
  const q = new URLSearchParams(hash.replace(/^#/, '')), state = q.get('state') ?? '', value = q.get('access_token')
  if (!value) return { state, error: 'denied' }
  if (!(q.get('scope') ?? '').split(' ').includes(SCOPE)) return { state, error: 'scope' }
  return { state, token: { value, until: Date.now() + (Number(q.get('expires_in')) || 3600) * 1000 - 60_000 } }
}
let stopWaiting = () => {}
/** Must be called directly from a tap, or the browser blocks the window. */
export const signIn = (done: (a: Answer) => void, email?: string) => {
  stopWaiting()
  const state = crypto.randomUUID(), url = 'https://accounts.google.com/o/oauth2/v2/auth?' + new URLSearchParams({
    client_id: GOOGLE_CLIENT_ID, redirect_uri: new URL('./', location.href.split('#')[0]).href, response_type: 'token', scope: SCOPE, state,
    ...(email ? { login_hint: email } : { prompt: 'select_account' }) })
  localStorage.setItem(WAITING, state)
  // The answer comes over a channel, because Google's pages cut the link between the two windows.
  const c = new BroadcastChannel(CHANNEL)
  stopWaiting = () => { c.close(); stopWaiting = () => {} }
  c.onmessage = e => {
    const a = e.data as Answer
    if (a?.state !== state) return
    c.postMessage('got ' + state); localStorage.removeItem(WAITING)
    setTimeout(stopWaiting, 500); done(a)
  }
  if (!window.open(url, 'wedge-google', 'popup,width=520,height=680')) location.href = url
}
/** Runs before the app. True when this window was only Google's way back, and its work is done. */
export const comeBack = async (): Promise<'app' | 'done' | 'failed'> => {
  if (!/[#&]state=/.test(location.hash) || !/[#&](access_token|error)=/.test(location.hash)) return 'app'
  const a = parse(location.hash)
  history.replaceState(null, '', location.pathname + '#/')
  const heard = await new Promise<boolean>(ok => {
    const c = new BroadcastChannel(CHANNEL), end = (v: boolean) => { c.close(); ok(v) }
    c.onmessage = e => { if (e.data === 'got ' + a.state) end(true) }
    c.postMessage(a); setTimeout(() => end(false), 1500)
  })
  if (heard) return 'done'
  // Nobody was waiting: Google opened in this same window, so the app continues here with the token.
  const mine = localStorage.getItem(WAITING) === a.state
  if (mine) localStorage.removeItem(WAITING)
  if (!mine || !a.token) return 'failed'
  token = a.token; fresh = true; return 'app'
}

// ---- requests
const flying = new Set<AbortController>()
/** Drops what is on its way. A request that already reached Drive is noticed by the next sync. */
export const cancel = () => { flying.forEach(c => c.abort()); flying.clear() }
const call = async (url: string, init: RequestInit = {}): Promise<Response> => {
  const t = getToken()
  if (!t) throw new DriveError('reconnect')
  let r: Response
  const c = new AbortController(), late = setTimeout(() => c.abort(), 90_000)
  flying.add(c)
  try { r = await fetch(url, { ...init, headers: { ...init.headers, Authorization: 'Bearer ' + t.value }, signal: c.signal, cache: 'no-store', referrerPolicy: 'no-referrer' }) } catch (e) { throw new DriveError('offline', String(e)) } finally { clearTimeout(late); flying.delete(c) }
  if (r.ok) return r
  const text = await r.text().catch(() => '')
  if (r.status === 401) { if (token === t) token = undefined; throw new DriveError('reconnect') }
  if (r.status === 404) throw new DriveError('missing')
  if (/storageQuotaExceeded/.test(text)) throw new DriveError('full')
  if (r.status === 429 || r.status >= 500 || /[rR]ateLimitExceeded/.test(text)) throw new DriveError('busy', String(r.status))
  throw new DriveError('refused', r.status + ' ' + text.slice(0, 300))
}

export type Kind = 'folder' | 'key' | 'client' | 'photo' | 'gone'
/** `i` is the record's id, `c` the client a picture belongs to, `k` the key that opens the file. Names never hold a person's details. */
export interface DriveFile { id: string; t: Kind; i: string; c: string; k: string; rev: string; created: number }
interface Raw { id: string; headRevisionId?: string; createdTime: string; trashed?: boolean; appProperties?: Record<string, string> }
const FIELDS = 'id,headRevisionId,createdTime,trashed,appProperties'
const read = (f: Raw): DriveFile => ({ id: f.id, t: f.appProperties?.t as Kind, i: f.appProperties?.i ?? '', c: f.appProperties?.c ?? '', k: f.appProperties?.k ?? '', rev: f.headRevisionId ?? '', created: Date.parse(f.createdTime) })

/** Everything the app keeps in Drive, oldest first. */
export const list = async (): Promise<DriveFile[]> => {
  const out: DriveFile[] = []
  let page = ''
  do {
    const r = await (await call(API + 'files?' + new URLSearchParams({ q: "appProperties has { key='wedge' and value='1' } and trashed = false", spaces: 'drive', pageSize: '1000', fields: `nextPageToken,files(${FIELDS})`, ...(page && { pageToken: page }) }))).json() as { files: Raw[]; nextPageToken?: string }
    out.push(...r.files.map(read)); page = r.nextPageToken ?? ''
  } while (page)
  return out.sort((a, b) => a.created - b.created || a.id.localeCompare(b.id))
}
/** The file as it is now, or nothing when it was deleted or moved to the bin. */
export const look = async (id: string): Promise<DriveFile | undefined> => {
  try { const f = await (await call(`${API}files/${id}?fields=${FIELDS}`)).json() as Raw; return f.trashed ? undefined : read(f) } catch (e) { if (e instanceof DriveError && e.why === 'missing') return undefined; throw e }
}
export const whoAmI = async () => ((await (await call(API + 'about?fields=user(emailAddress,permissionId)')).json()) as { user: { emailAddress: string; permissionId: string } }).user

const props = (p: Partial<Pick<DriveFile, 't' | 'i' | 'c' | 'k'>>) => ({ wedge: '1', ...p })
export const createFolder = async () => read(await (await call(`${API}files?fields=${FIELDS}`, { method: 'POST', headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ name: 'Wedge (לא למחוק)', description: 'הגיבוי המוצפן של וואדג׳. הקבצים נפתחים רק בתוך האפליקציה.', mimeType: 'application/vnd.google-apps.folder', appProperties: props({ t: 'folder' }) }) })).json())
export const create = async (folder: string, p: Pick<DriveFile, 't' | 'k'> & Partial<Pick<DriveFile, 'i' | 'c'>>, body: Blob) => {
  const edge = 'wedge-' + crypto.randomUUID(), meta = { name: p.t + (p.i ? '-' + p.i : '') + '.wedge', parents: [folder], mimeType: 'application/octet-stream', appProperties: props(p) }
  return read(await (await call(`${UPLOAD}?uploadType=multipart&fields=${FIELDS}`, { method: 'POST', headers: { 'Content-Type': 'multipart/related; boundary=' + edge },
    body: new Blob([`--${edge}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify(meta)}\r\n--${edge}\r\nContent-Type: application/octet-stream\r\n\r\n`, body, `\r\n--${edge}--`]) })).json())
}
export const update = async (id: string, body: Blob) => read(await (await call(`${UPLOAD}/${id}?uploadType=media&fields=${FIELDS}`, { method: 'PATCH', headers: { 'Content-Type': 'application/octet-stream' }, body })).json())
export const download = async (id: string, rev?: string): Promise<Bytes> => new Uint8Array(await (await call(`${API}files/${id}${rev ? '/revisions/' + rev : ''}?alt=media`)).arrayBuffer())
/** Deletes for good, with the file's older versions, without passing through the bin. */
export const erase = async (id: string) => { try { await call(API + 'files/' + id, { method: 'DELETE' }) } catch (e) { if (!(e instanceof DriveError && e.why === 'missing')) throw e } }
/** The version that was there just before `rev`. */
export const before = async (id: string, rev: string): Promise<string | undefined> => {
  const all: string[] = []
  let page = ''
  do {
    const r = await (await call(`${API}files/${id}/revisions?` + new URLSearchParams({ pageSize: '1000', fields: 'nextPageToken,revisions(id)', ...(page && { pageToken: page }) }))).json() as { revisions: { id: string }[]; nextPageToken?: string }
    all.push(...r.revisions.map(x => x.id)); page = r.nextPageToken ?? ''
  } while (page)
  return all[all.indexOf(rev) - 1]
}
export const pack = (s: Sealed) => new Blob([s.iv, s.ct])
export const unpack = (b: Bytes): Sealed => ({ iv: b.slice(0, 12), ct: b.slice(12) })
