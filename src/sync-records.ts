import type { Folder, Library, Note } from './model.ts'
import { sameFolder, sameNote } from './reconcile.ts'

export type SyncChange =
  | { kind: 'folder'; id: string; value: Folder | null }
  | { kind: 'note'; id: string; value: Note | null }

export interface ChangePage {
  revision: number
  changes: SyncChange[]
  next: string | null
}

const encoder = new TextEncoder()
const recordLimit = 1_800_000
const batchLimit = 500_000
const batchCount = 30

export function applyChanges(library: Library, changes: SyncChange[]): Library {
  if (!changes.length) return library
  const notes = new Map(library.notes.map(note => [note.id, note]))
  const folders = new Map(library.folders.map(folder => [folder.id, folder]))
  for (const change of changes) {
    if (change.kind === 'note') {
      if (change.value) notes.set(change.id, change.value)
      else notes.delete(change.id)
    } else {
      if (change.value) folders.set(change.id, change.value)
      else folders.delete(change.id)
    }
  }
  return { folders: [...folders.values()], notes: [...notes.values()] }
}

function collectionChanges<T extends { id: string }, Kind extends SyncChange['kind']>(
  from: T[], to: T[], kind: Kind, equal: (left?: T, right?: T) => boolean,
) {
  const before = new Map(from.map(value => [value.id, value]))
  const after = new Map(to.map(value => [value.id, value]))
  const changes: { kind: Kind; id: string; value: T | null }[] = []
  for (const id of before.keys()) {
    if (!after.has(id)) changes.push({ kind, id, value: null })
  }
  for (const [id, value] of after) {
    if (!equal(before.get(id), value)) changes.push({ kind, id, value })
  }
  return changes
}

export function diffLibraries(from: Library, to: Library): SyncChange[] {
  const folders = collectionChanges(from.folders, to.folders, 'folder', sameFolder)
  return [
    ...folders.filter(folder => folder.value !== null),
    ...collectionChanges(from.notes, to.notes, 'note', sameNote),
    ...folders.filter(folder => folder.value === null),
  ]
}

export function splitChanges(changes: SyncChange[]) {
  const batches: SyncChange[][] = []
  const oversized: SyncChange[] = []
  let current: SyncChange[] = []
  let bytes = 0
  for (const change of changes) {
    const size = encoder.encode(JSON.stringify(change)).length
    if (size > recordLimit) {
      oversized.push(change)
      continue
    }
    if (current.length && (current.length >= batchCount || bytes + size + 1 > batchLimit)) {
      batches.push(current)
      current = []
      bytes = 0
    }
    current.push(change)
    bytes += size + 1
  }
  if (current.length) batches.push(current)
  return { batches, oversized }
}
