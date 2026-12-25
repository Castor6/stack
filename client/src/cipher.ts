import { openDB, type DBSchema, type IDBPDatabase } from 'idb'

interface CacheSchema extends DBSchema {
  originals: { key: string; value: { iv: Uint8Array<ArrayBuffer>; data: ArrayBuffer } }
  usage: { key: string; value: { id: string; size: number; time: number } }
}
let conn: Promise<IDBPDatabase<CacheSchema>> | undefined
let limit = 256 * 1024 * 1024
const keys = new Map<boolean, CryptoKey>()

function database() {
  return (conn ??= openDB<CacheSchema>('stack', 1, {
    upgrade(db) {
      db.createObjectStore('originals')
      db.createObjectStore('usage', { keyPath: 'id' })
    },
    blocking() {
      void conn?.then((db) => db.close())
      conn = undefined
    },
    terminated() {
      conn = undefined
    },
  }))
}

export async function useKey(isPrivate: boolean, encoded: string, valid: () => boolean) {
  const raw = Uint8Array.from(atob(encoded), (c) => c.charCodeAt(0))
  const key = await crypto.subtle.importKey('raw', raw, 'AES-GCM', false, ['encrypt', 'decrypt'])
  raw.fill(0)
  if (valid()) keys.set(isPrivate, key)
  void navigator.storage
    ?.estimate?.()
    .then(({ quota }) => {
      if (quota) limit = Math.min(1024 ** 3, Math.floor(quota * 0.1))
    })
    .catch(() => {})
}
export function clearKeys(all = false) {
  if (all) keys.clear()
  else keys.delete(true)
}
export function cacheKey(isPrivate: boolean) {
  const key = keys.get(isPrivate)
  if (!key) throw new DOMException('Locked', 'AbortError')
  return key
}

const aad = (id: string) => new TextEncoder().encode(id)
export async function readCache(key: CryptoKey, id: string) {
  try {
    const db = await database()
    const cached = await db.get('originals', id)
    if (!cached) return
    const data = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: cached.iv, additionalData: aad(id) },
      key,
      cached.data,
    )
    void db.put('usage', { id, size: cached.data.byteLength, time: Date.now() }).catch(() => {})
    return data
  } catch {
    return
  }
}

async function evict(space: number) {
  const db = await database()
  const tx = db.transaction(['usage', 'originals'], 'readwrite')
  const usage = tx.objectStore('usage')
  const entries = await usage.getAll()
  let size = entries.reduce((s, e) => s + e.size, 0)
  for (const entry of entries.sort((a, b) => a.time - b.time)) {
    if (size <= space) break
    await Promise.all([usage.delete(entry.id), tx.objectStore('originals').delete(entry.id)])
    size -= entry.size
  }
  await tx.done
}

export async function writeCache(key: CryptoKey, id: string, bytes: ArrayBuffer) {
  if (bytes.byteLength > limit) return
  const iv = crypto.getRandomValues(new Uint8Array(12))
  const data = await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: aad(id) }, key, bytes)
  const db = await database()
  const write = async () => {
    const tx = db.transaction(['originals', 'usage'], 'readwrite')
    await Promise.all([
      tx.objectStore('originals').put({ iv, data }, id),
      tx.objectStore('usage').put({ id, size: data.byteLength, time: Date.now() }),
      tx.done,
    ])
  }
  try {
    await write()
  } catch (error) {
    if (!(error instanceof DOMException) || error.name !== 'QuotaExceededError') throw error
    await evict(limit / 2)
    await write()
  }
  await evict(limit)
}

export async function forgetCache(id: string) {
  const db = await database()
  const tx = db.transaction(['originals', 'usage'], 'readwrite')
  await Promise.all([
    tx.objectStore('originals').delete(id),
    tx.objectStore('usage').delete(id),
    tx.done,
  ])
}
