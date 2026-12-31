// AES-GCM for the data, PBKDF2 for turning a code into a key. Web Crypto only, nothing home-made.
export type Bytes = Uint8Array<ArrayBuffer>
export interface Sealed { iv: Bytes; ct: Bytes }
export interface Wrapped extends Sealed { salt: Bytes; iter: number }

export const ITER = 600_000
const enc = new TextEncoder(), dec = new TextDecoder()
export const random = (n: number): Bytes => crypto.getRandomValues(new Uint8Array(n))

const derive = async (secret: string, salt: Bytes, iter: number) => {
  const base = await crypto.subtle.importKey('raw', enc.encode(secret.normalize('NFKC')), 'PBKDF2', false, ['deriveKey'])
  return crypto.subtle.deriveKey({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations: iter }, base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt'])
}
export const importKey = (raw: Bytes) => crypto.subtle.importKey('raw', raw, 'AES-GCM', false, ['encrypt', 'decrypt'])

export const sealBytes = async (key: CryptoKey, data: Bytes, aad: string): Promise<Sealed> => {
  const iv = random(12)
  return { iv, ct: new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: enc.encode(aad) }, key, data)) }
}
export const openBytes = async (key: CryptoKey, s: Sealed, aad: string): Promise<Bytes> =>
  new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: s.iv, additionalData: enc.encode(aad) }, key, s.ct))

/** `aad` ties the ciphertext to its place, so a record cannot be swapped for another. */
export const seal = (key: CryptoKey, value: unknown, aad: string) => sealBytes(key, enc.encode(JSON.stringify(value)), aad)
export const open = async <T>(key: CryptoKey, s: Sealed, aad: string): Promise<T> => JSON.parse(dec.decode(await openBytes(key, s, aad)))

export const wrap = async (raw: Bytes, secret: string): Promise<Wrapped> => {
  const salt = random(16)
  return { salt, iter: ITER, ...(await sealBytes(await derive(secret, salt, ITER), raw, 'key')) }
}
export const unwrap = async (w: Wrapped, secret: string): Promise<Bytes> => openBytes(await derive(secret, w.salt, w.iter), w, 'key')

// No 0/O, 1/I/L: the code is copied by hand. 31 letters, 16 places: about 79 bits.
const LETTERS = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'
export const newRecovery = () => {
  let out = ''
  while (out.length < 16) for (const b of random(16)) if (b < 248 && out.length < 16) out += LETTERS[b % 31]
  return out.match(/.{4}/g)!.join('-')
}
export const cleanRecovery = (s: string) => (s.toUpperCase().replace(/[^A-Z0-9]/g, '').match(/.{1,4}/g) ?? []).join('-')

export const b64 = (b: Bytes) => { let s = ''; for (let i = 0; i < b.length; i += 8192) s += String.fromCharCode(...b.subarray(i, i + 8192)); return btoa(s) }
export const unb64 = (s: string): Bytes => { const t = atob(s), out = new Uint8Array(t.length); for (let i = 0; i < t.length; i++) out[i] = t.charCodeAt(i); return out }
