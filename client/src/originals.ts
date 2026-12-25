import { TYPES, type Photo } from '../../shared/model'
import { api } from './api'
import { cacheKey, clearKeys, readCache, writeCache, forgetCache } from './cipher'

// A shared queue bounds both network transfers and the HEIC working set.
function limitTo(limit: number) {
  let count = 0
  const queue: Array<() => void> = []
  return async function run<T>(signal: AbortSignal, fn: () => Promise<T>) {
    if (count === limit) await new Promise<void>((resolve) => queue.push(resolve))
    else count++
    try {
      signal.throwIfAborted()
      return await fn()
    } finally {
      const next = queue.shift()
      if (next) next()
      else count--
    }
  }
}
const load = limitTo(3)
const decode = limitTo(1)

function heic(bytes: ArrayBuffer, signal: AbortSignal) {
  return decode(
    signal,
    () =>
      new Promise<Blob>((resolve, reject) => {
        const worker = new Worker(new URL('./heic.worker.ts', import.meta.url), { type: 'module' })
        const abort = () => finish(null)
        const timeout = setTimeout(abort, 60_000)
        function finish(result: Blob | null) {
          clearTimeout(timeout)
          signal.removeEventListener('abort', abort)
          worker.terminate()
          if (result) resolve(result)
          else reject(new Error('无法解码 HEIC'))
        }
        signal.addEventListener('abort', abort, { once: true })
        worker.onmessage = ({ data }) => {
          if (!data?.rgba) return finish(data)
          // Some WebKit builds expose ImageData in workers but only encode on the main thread.
          try {
            const canvas = document.createElement('canvas')
            canvas.width = data.width
            canvas.height = data.height
            canvas
              .getContext('2d')!
              .putImageData(
                new ImageData(new Uint8ClampedArray(data.rgba), data.width, data.height),
                0,
                0,
              )
            canvas.toBlob((blob) => {
              canvas.width = canvas.height = 0
              finish(blob)
            }, 'image/png')
          } catch {
            abort()
          }
        }
        worker.onerror = abort
        worker.postMessage(bytes, [bytes])
      }),
  )
}

// Only the original is shared. Album captions and framing stay outside this cache.
export function requiresGrant(photo: Photo) {
  return photo.isPrivate && !photo.alsoInNormalAlbum
}

async function getBytes(photo: Photo, id: string, signal: AbortSignal) {
  if (photo.entryId) return api.original(photo, signal)
  const key = cacheKey(requiresGrant(photo))
  const fetchOrRead = async () => {
    signal.throwIfAborted()
    const cached = await readCache(key, id)
    signal.throwIfAborted()
    if (cached && cached.byteLength === photo.bytes) return cached
    const data = await api.original(photo, signal)
    signal.throwIfAborted()
    if (data.byteLength !== photo.bytes) throw new Error('照片不完整')
    await writeCache(key, id, data).catch(() => {})
    return data
  }
  if (navigator.locks) return navigator.locks.request('stack:' + id, { signal }, fetchOrRead)
  return fetchOrRead()
}

async function displayURL(photo: Photo, id: string, signal: AbortSignal) {
  const bytes = await getBytes(photo, id, signal)
  signal.throwIfAborted()
  const native = URL.createObjectURL(new Blob([bytes], { type: TYPES[photo.format] }))
  if (photo.format !== 'HEIC') return native
  const probe = new Image()
  try {
    probe.src = native
    await probe.decode()
    return native
  } catch {
    URL.revokeObjectURL(native)
    const display = await heic(bytes, signal)
    signal.throwIfAborted()
    return URL.createObjectURL(display)
  } finally {
    probe.removeAttribute('src')
  }
}

type Slot = {
  private: boolean
  refs: number
  controller: AbortController
  url?: string
  pending: Promise<string>
  timer?: number
}
const slots = new Map<string, Slot>()

function dispose(id: string, slot: Slot) {
  if (slots.get(id) !== slot) return
  slots.delete(id)
  clearTimeout(slot.timer)
  slot.controller.abort()
  if (slot.url) URL.revokeObjectURL(slot.url)
}

export function flush(all = false) {
  clearKeys(all)
  for (const [id, slot] of slots) if (all || slot.private) dispose(id, slot)
}

function identifier(photo: Photo) {
  return photo.id + '.' + photo.version
}

export async function forget(photo: Photo) {
  const id = identifier(photo)
  const remove = () => forgetCache(id)
  try {
    if (navigator.locks) await navigator.locks.request('stack:' + id, remove)
    else await remove()
  } catch {
    // The encrypted cache may be disabled by the browser.
  }
}

export function acquire(photo: Photo) {
  const key = identifier(photo)
  const id = photo.entryId ?? (requiresGrant(photo) ? 'private:' : '') + key
  let entry = slots.get(id)
  if (!entry) {
    const controller = new AbortController()
    const { signal } = controller
    const pending = load(signal, () => displayURL(photo, key, signal))
      .then((url) => {
        if (signal.aborted) URL.revokeObjectURL(url)
        signal.throwIfAborted()
        entry!.url = url
        return url
      })
      .catch((error) => {
        dispose(id, entry!)
        throw error
      })
    entry = { refs: 0, controller, pending, private: requiresGrant(photo) }
    slots.set(id, entry)
  }
  const slot = entry
  slot.refs++
  clearTimeout(slot.timer)
  return {
    pending: slot.pending,
    release() {
      if (--slot.refs === 0) slot.timer = window.setTimeout(() => dispose(id, slot), 700)
    },
  }
}
