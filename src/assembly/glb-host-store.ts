// Binary store for imported .glb / .gltf host models in Scene Assembly Studio.
// Keeps multi-MB buffers in an in-memory Map + IndexedDB (never inside localStorage or 40-step Undo snapshots).

export const MAX_GLB_HOST_BYTES = 24 * 1024 * 1024
export const MAX_PORTABLE_INLINE_GLB_BYTES = 12 * 1024 * 1024

const DB_NAME = 'vegetation-studio-glb-hosts-db'
const STORE_NAME = 'hosts'
const DB_VERSION = 1

export interface StoredGlbHostRecord {
  assetKey: string
  filename: string
  buffer: ArrayBuffer
}

const memCache = new Map<string, StoredGlbHostRecord>()

function openDb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined') return Promise.resolve(null)
  return new Promise(resolve => {
    try {
      const req = indexedDB.open(DB_NAME, DB_VERSION)
      req.onupgradeneeded = () => {
        const db = req.result
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          db.createObjectStore(STORE_NAME, { keyPath: 'assetKey' })
        }
      }
      req.onsuccess = () => resolve(req.result)
      req.onerror = () => resolve(null)
    } catch {
      resolve(null)
    }
  })
}

export function arrayBufferToBase64(buf: ArrayBuffer): string {
  const bytes = new Uint8Array(buf)
  const chunk = 0x8000
  const parts: string[] = []
  for (let i = 0; i < bytes.length; i += chunk) {
    parts.push(String.fromCharCode(...bytes.subarray(i, Math.min(bytes.length, i + chunk))))
  }
  return btoa(parts.join(''))
}

export function base64ToArrayBuffer(b64: string): ArrayBuffer {
  const raw = atob(b64)
  const bytes = new Uint8Array(raw.length)
  for (let i = 0; i < raw.length; i++) {
    bytes[i] = raw.charCodeAt(i)
  }
  return bytes.buffer
}

export function registerMemoryGlbHost(assetKey: string, filename: string, buffer: ArrayBuffer): void {
  if (!assetKey || buffer.byteLength > MAX_GLB_HOST_BYTES) return
  memCache.set(assetKey, { assetKey, filename, buffer: buffer.slice(0) })
}

export function getMemoryGlbHost(assetKey: string): StoredGlbHostRecord | undefined {
  return memCache.get(assetKey)
}

export function clearGlbHostMemoryCache(): void {
  memCache.clear()
}

export async function putGlbHostBinary(assetKey: string, filename: string, buffer: ArrayBuffer): Promise<void> {
  if (!assetKey) throw new Error('无效的宿主资产键名')
  if (buffer.byteLength <= 0) throw new Error('宿主模型文件为空')
  if (buffer.byteLength > MAX_GLB_HOST_BYTES) {
    throw new Error(`宿主模型体积超过限制（最大 ${Math.round(MAX_GLB_HOST_BYTES / (1024 * 1024))} MB）`)
  }
  const copy = buffer.slice(0)
  memCache.set(assetKey, { assetKey, filename, buffer: copy })
  const db = await openDb()
  if (!db) return
  await new Promise<void>(resolve => {
    try {
      const tx = db.transaction(STORE_NAME, 'readwrite')
      tx.objectStore(STORE_NAME).put({ assetKey, filename, buffer: copy })
      tx.oncomplete = () => { db.close(); resolve() }
      tx.onerror = () => { db.close(); resolve() }
      tx.onabort = () => { db.close(); resolve() }
    } catch {
      db.close()
      resolve()
    }
  })
}

export async function getGlbHostBinary(assetKey: string): Promise<StoredGlbHostRecord | undefined> {
  if (!assetKey) return undefined
  const mem = memCache.get(assetKey)
  if (mem) return mem
  const db = await openDb()
  if (!db) return undefined
  return new Promise(resolve => {
    try {
      const tx = db.transaction(STORE_NAME, 'readonly')
      const req = tx.objectStore(STORE_NAME).get(assetKey)
      req.onsuccess = () => {
        const res = req.result as StoredGlbHostRecord | undefined
        if (res && res.buffer instanceof ArrayBuffer) {
          memCache.set(assetKey, res)
          resolve(res)
        } else {
          resolve(undefined)
        }
        db.close()
      }
      req.onerror = () => { db.close(); resolve(undefined) }
    } catch {
      db.close()
      resolve(undefined)
    }
  })
}

export async function exportGlbHostBase64(assetKey: string): Promise<string | undefined> {
  const rec = await getGlbHostBinary(assetKey)
  if (!rec || rec.buffer.byteLength > MAX_PORTABLE_INLINE_GLB_BYTES) return undefined
  return arrayBufferToBase64(rec.buffer)
}

export async function importGlbHostBase64(assetKey: string, filename: string, base64: string): Promise<void> {
  const buf = base64ToArrayBuffer(base64)
  await putGlbHostBinary(assetKey, filename, buf)
}
