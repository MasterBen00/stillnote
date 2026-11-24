import { makeStarterLibrary } from './sample'
import type { Library } from './model'

export type LibraryChange = (library: Library) => Library
const store = 'library'
const key = 'current'
let database: Promise<IDBDatabase> | undefined

function openDatabase(): Promise<IDBDatabase> {
  if (database) return database
  database = new Promise((resolve, reject) => {
    const request = indexedDB.open('stillnote', 1)
    request.onupgradeneeded = () => request.result.createObjectStore(store)
    request.onsuccess = () => {
      request.result.onversionchange = () => {
        request.result.close()
        database = undefined
      }
      resolve(request.result)
    }
    request.onerror = () => reject(request.error)
  })
  database.catch(() => { database = undefined })
  return database
}

// Initialization and every update read and write inside one transaction.
export async function changeLibrary(change?: LibraryChange): Promise<Library> {
  const db = await openDatabase()
  return new Promise((resolve, reject) => {
    const transaction = db.transaction(store, 'readwrite')
    const records = transaction.objectStore(store)
    const request = records.get(key)
    let result: Library
    request.onsuccess = () => {
      try {
        const existing = request.result as Library | undefined
        result = existing ?? makeStarterLibrary()
        if (change) result = change(result)
        if (!existing || change) records.put(result, key)
      } catch (error) {
        transaction.abort()
        reject(error)
      }
    }
    transaction.oncomplete = () => resolve(result)
    transaction.onabort = () => reject(transaction.error ?? new Error('Could not save notes.'))
  })
}
