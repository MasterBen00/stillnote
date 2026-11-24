import { makeStarterLibrary } from './sample'
import { emptyLibrary, type Library } from './model'

export type LibraryChange = (library: Library) => Library
export interface Replica { library: Library; base: Library; revision: number }
const store = 'library'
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

async function changeRecord<T>(key: string, initial: () => T, change?: (value: T) => T): Promise<T> {
  const db = await openDatabase()
  return new Promise((resolve, reject) => {
    const transaction = db.transaction(store, 'readwrite')
    const records = transaction.objectStore(store)
    const request = records.get(key)
    let result: T
    request.onsuccess = () => {
      try {
        const existing = request.result as T | undefined
        result = existing ?? initial()
        if (change) result = change(result)
        if (!existing || result !== existing) records.put(result, key)
      } catch (error) {
        transaction.abort()
        reject(error)
      }
    }
    transaction.oncomplete = () => resolve(result)
    transaction.onabort = () => reject(transaction.error ?? new Error('Could not save notes.'))
  })
}

export function changeReplica(accountId: string, change?: (replica: Replica) => Replica): Promise<Replica> {
  return changeRecord('account:' + accountId, () => ({ library: emptyLibrary(), base: emptyLibrary(), revision: 0 }), change)
}

export async function changeLibrary(change?: LibraryChange, accountId?: string): Promise<Library> {
  if (!accountId) return changeRecord('current', makeStarterLibrary, change)
  const result = await changeReplica(accountId, change ? state => ({ ...state, library: change(state.library) }) : undefined)
  return result.library
}

export async function readImportableNotes(): Promise<Library> {
  const local = await changeLibrary()
  const starter = makeStarterLibrary()
  const notes = local.notes.filter(note => {
    const sample = starter.notes.find(item => item.id === note.id)
    return !sample || ['title', 'body', 'folderId', 'pinned', 'deletedAt'].some(key =>
      note[key as keyof typeof note] !== sample[key as keyof typeof note])
      || JSON.stringify(note.tasks) !== JSON.stringify(sample.tasks)
  })
  const usedFolders = new Set(notes.map(note => note.folderId))
  return { notes, folders: local.folders.filter(folder => usedFolders.has(folder.id) || !starter.folders.some(item => item.id === folder.id)) }
}
