// Turns a picked picture into a small JPEG. Redrawing it also drops the location and device details that phones attach.
import type { Bytes } from './crypto'
export interface Shot { bytes: Bytes; w: number; h: number }
export const MAX = 1600, PROFILE = 480

const decode = async (file: Blob): Promise<ImageBitmap | HTMLImageElement> => {
  try { return await createImageBitmap(file, { imageOrientation: 'from-image' }) } catch {
    const url = URL.createObjectURL(file), img = new Image()
    try { img.src = url; await img.decode(); return img } finally { URL.revokeObjectURL(url) }
  }
}
/** Null when the browser cannot read the picture. */
export const shrink = async (file: Blob, square: boolean): Promise<Shot | null> => {
  let src: ImageBitmap | HTMLImageElement
  try { src = await decode(file) } catch { return null }
  const W = 'naturalWidth' in src ? src.naturalWidth : src.width, H = 'naturalHeight' in src ? src.naturalHeight : src.height
  if (!W || !H) return null
  const side = Math.min(W, H), k = square ? Math.min(1, PROFILE / side) : Math.min(1, MAX / Math.max(W, H))
  const c = document.createElement('canvas'); c.width = Math.max(1, Math.round((square ? side : W) * k)); c.height = Math.max(1, Math.round((square ? side : H) * k))
  const x = c.getContext('2d')!
  x.fillStyle = '#fff'; x.fillRect(0, 0, c.width, c.height); x.imageSmoothingQuality = 'high'
  if (square) x.drawImage(src, (W - side) / 2, (H - side) / 2, side, side, 0, 0, c.width, c.height)
  else x.drawImage(src, 0, 0, c.width, c.height)
  if ('close' in src) src.close()
  const blob = await new Promise<Blob | null>(r => c.toBlob(r, 'image/jpeg', .85))
  return blob && { bytes: new Uint8Array(await blob.arrayBuffer()), w: c.width, h: c.height }
}
