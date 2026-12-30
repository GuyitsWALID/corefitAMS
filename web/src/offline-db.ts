const DB_NAME = 'corefit-ams-offline'
const DB_VERSION = 1
const STORE_OFFLINE_CHANGES = 'offline_changes'
const STORE_PHYSICAL_ATTEMPTS = 'physical_attempts'

export interface StoredOfflineChange {
  id: string
  scopeKey: string
  request_id: string
  operation_kind?: 'concern' | 'entry'
  athlete: string
  athlete_id?: string
  enrolment_id?: string
  event_protocol_id?: string
  entry_status?: 'completed' | 'deferred' | 'invalid'
  expected_revision?: number
  readings?: Record<string, number>
  detail: string
  relayed: boolean
  state: 'saved_device' | 'syncing' | 'synced' | 'late_review' | 'conflict' | 'rejected'
  reason?: string
  updated_at: string
}

export interface StoredPhysicalAttempt {
  id: string
  scopeKey: string
  request_id: string
  order: number
  athlete: string
  value: string
  source: string
  recorded_at: string
  kind: 'single' | 'agreed_same_run' | 'separate_ordered'
  protocolVersion?: string
  synced: boolean
}

function openOfflineDb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined') return Promise.resolve(null)
  return new Promise(resolve => {
    try {
      const req = indexedDB.open(DB_NAME, DB_VERSION)
      req.onupgradeneeded = () => {
        const db = req.result
        if (!db.objectStoreNames.contains(STORE_OFFLINE_CHANGES)) {
          const store = db.createObjectStore(STORE_OFFLINE_CHANGES, { keyPath: 'id' })
          store.createIndex('scopeKey', 'scopeKey', { unique: false })
        }
        if (!db.objectStoreNames.contains(STORE_PHYSICAL_ATTEMPTS)) {
          const store = db.createObjectStore(STORE_PHYSICAL_ATTEMPTS, { keyPath: 'id' })
          store.createIndex('scopeKey', 'scopeKey', { unique: false })
        }
      }
      req.onsuccess = () => resolve(req.result)
      req.onerror = () => resolve(null)
    } catch {
      resolve(null)
    }
  })
}

export async function loadOfflineChanges(scopeKey: string): Promise<StoredOfflineChange[]> {
  const db = await openOfflineDb()
  if (!db) return []
  return new Promise(resolve => {
    try {
      const tx = db.transaction(STORE_OFFLINE_CHANGES, 'readonly')
      const idx = tx.objectStore(STORE_OFFLINE_CHANGES).index('scopeKey')
      const req = idx.getAll(scopeKey)
      req.onsuccess = () => {
        const rows = Array.isArray(req.result) ? req.result as StoredOfflineChange[] : []
        rows.sort((a, b) => b.updated_at.localeCompare(a.updated_at))
        resolve(rows)
      }
      req.onerror = () => resolve([])
    } catch {
      resolve([])
    }
  })
}

export async function saveOfflineChanges(scopeKey: string, items: StoredOfflineChange[]): Promise<void> {
  const db = await openOfflineDb()
  if (!db) return
  await new Promise<void>(resolve => {
    try {
      const tx = db.transaction(STORE_OFFLINE_CHANGES, 'readwrite')
      const store = tx.objectStore(STORE_OFFLINE_CHANGES)
      const idx = store.index('scopeKey')
      const existingReq = idx.getAllKeys(scopeKey)
      existingReq.onsuccess = () => {
        const keys = Array.isArray(existingReq.result) ? existingReq.result : []
        for (const k of keys) store.delete(k)
        for (const item of items) store.put({ ...item, scopeKey })
      }
      tx.oncomplete = () => resolve()
      tx.onerror = () => resolve()
    } catch {
      resolve()
    }
  })
}

export async function loadPhysicalAttempts(scopeKey: string): Promise<StoredPhysicalAttempt[]> {
  const db = await openOfflineDb()
  if (!db) return []
  return new Promise(resolve => {
    try {
      const tx = db.transaction(STORE_PHYSICAL_ATTEMPTS, 'readonly')
      const idx = tx.objectStore(STORE_PHYSICAL_ATTEMPTS).index('scopeKey')
      const req = idx.getAll(scopeKey)
      req.onsuccess = () => {
        const rows = Array.isArray(req.result) ? req.result as StoredPhysicalAttempt[] : []
        rows.sort((a, b) => a.order - b.order)
        resolve(rows)
      }
      req.onerror = () => resolve([])
    } catch {
      resolve([])
    }
  })
}

export async function savePhysicalAttempts(scopeKey: string, items: StoredPhysicalAttempt[]): Promise<void> {
  const db = await openOfflineDb()
  if (!db) return
  await new Promise<void>(resolve => {
    try {
      const tx = db.transaction(STORE_PHYSICAL_ATTEMPTS, 'readwrite')
      const store = tx.objectStore(STORE_PHYSICAL_ATTEMPTS)
      const idx = store.index('scopeKey')
      const existingReq = idx.getAllKeys(scopeKey)
      existingReq.onsuccess = () => {
        const keys = Array.isArray(existingReq.result) ? existingReq.result : []
        for (const k of keys) store.delete(k)
        for (const item of items) store.put({ ...item, scopeKey })
      }
      tx.oncomplete = () => resolve()
      tx.onerror = () => resolve()
    } catch {
      resolve()
    }
  })
}
