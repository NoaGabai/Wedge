// A stand-in for Google Drive's file service, with only what the app uses. Shared by the unit tests and the browser tests.
export const fakeDrive = () => {
  const files = new Map(), tokens = new Map(), log = []
  let n = 0
  const d = {
    files, tokens, log, fail: null, hook: null, userOf: t => tokens.get(t),
    login(user, token = 'tok' + ++n) { tokens.set(token, user); return token },
    of: t => [...files.values()].filter(f => !f.trashed && f.appProperties?.t === t),
    async handle(method, address, headers, body) {
      const url = new URL(address), path = url.pathname, q = url.searchParams, json = (o, status = 200) => ({ status, type: 'application/json', body: new TextEncoder().encode(JSON.stringify(o)) })
      const auth = Object.entries(headers).find(([k]) => k.toLowerCase() === 'authorization')?.[1] ?? '', user = tokens.get(auth.replace('Bearer ', ''))
      log.push(method + ' ' + path + (q.get('uploadType') ? ' upload' : ''))
      if (!user) return json({ error: 'auth' }, 401)
      if (d.fail) { const f = d.fail(method, path); if (f) return json({ error: { errors: [{ reason: f.reason ?? '' }] } }, f.status) }
      const out = f => json({ id: f.id, headRevisionId: f.revs.at(-1)?.id, createdTime: new Date(f.at).toISOString(), trashed: f.trashed, appProperties: f.appProperties })
      const add = (meta, bytes) => { const f = { id: 'f' + ++n, user, at: Date.now(), trashed: false, ...meta, revs: bytes ? [{ id: 'r' + ++n, bytes }] : [] }; files.set(f.id, f); return f }
      if (path === '/drive/v3/about') return json({ user: { emailAddress: user + '@example.com', permissionId: user } })
      if (path === '/drive/v3/files' && method === 'GET') { const all = [...files.values()].filter(f => f.user === user && !f.trashed && !files.get(f.parents?.[0])?.trashed), from = Number(q.get('pageToken') ?? 0), size = d.page ?? 1000
        return json({ files: all.slice(from, from + size).map(f => JSON.parse(new TextDecoder().decode(out(f).body))), ...(from + size < all.length && { nextPageToken: String(from + size) }) }) }
      if (path === '/drive/v3/files' && method === 'POST') return out(add(JSON.parse(new TextDecoder().decode(body))))
      if (path === '/upload/drive/v3/files') {
        const type = Object.entries(headers).find(([k]) => k.toLowerCase() === 'content-type')[1], edge = type.split('boundary=')[1], text = new TextDecoder('latin1').decode(body)
        const one = text.indexOf('\r\n\r\n') + 4, end = text.indexOf('\r\n--' + edge, one), two = text.indexOf('\r\n\r\n', end) + 4, stop = text.lastIndexOf('\r\n--' + edge)
        return out(add(JSON.parse(new TextDecoder().decode(body.slice(one, end))), body.slice(two, stop)))
      }
      const id = path.match(/files\/([^/]+)/)?.[1], f = files.get(id), rev = path.match(/revisions\/([^/]+)/)?.[1]
      if (!f || f.user !== user) return json({ error: 'missing' }, 404)
      if (method === 'DELETE') { files.delete(id); return { status: 204, body: new Uint8Array() } }
      if (method === 'PATCH') { await d.hook?.(f); f.revs.push({ id: 'r' + ++n, bytes: body }); return out(f) }
      if (path.endsWith('/revisions')) return json({ revisions: f.revs.map(r => ({ id: r.id })) })
      if (q.get('alt') === 'media') return { status: 200, type: 'application/octet-stream', body: (rev ? f.revs.find(r => r.id === rev) : f.revs.at(-1)).bytes }
      return out({ ...f, trashed: f.trashed || !!files.get(f.parents?.[0])?.trashed })
    },
  }
  return d
}
