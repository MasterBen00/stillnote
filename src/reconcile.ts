import type { Folder, Library, Note } from './model.ts'

export function sameFolder(left?: Folder, right?: Folder): boolean {
  return left === right || Boolean(left && right && left.id === right.id && left.name === right.name)
}

export function sameNote(left?: Note, right?: Note): boolean {
  return left === right || Boolean(left && right && left.id === right.id && left.title === right.title
    && left.body === right.body && left.folderId === right.folderId && left.pinned === right.pinned
    && left.deletedAt === right.deletedAt && left.conflictOf === right.conflictOf && left.tasks.length === right.tasks.length
    && left.tasks.every((task, index) => {
      const other = right.tasks[index]
      return other && task.id === other.id && task.text === other.text && task.checked === other.checked
    }))
}

function sameItems<T extends { id: string }>(left: T[], right: T[], equal: (a?: T, b?: T) => boolean) {
  if (left.length !== right.length) return false
  const target = new Map(right.map(item => [item.id, item]))
  return left.every(item => equal(item, target.get(item.id)))
}

export function sameLibrary(left: Library, right: Library): boolean {
  return sameItems(left.folders, right.folders, sameFolder) && sameItems(left.notes, right.notes, sameNote)
}

function choices<T extends { id: string }>(base: T[], local: T[], remote: T[]) {
  const maps = [base, local, remote].map(items => new Map(items.map(item => [item.id, item])))
  const ids = new Set([...remote, ...local, ...base].map(item => item.id))
  return [...ids].map(id => [maps[0]?.get(id), maps[1]?.get(id), maps[2]?.get(id)] as const)
}

export function reconcileLibraries(base: Library, local: Library, remote: Library, conflictId = (_noteId: string) => crypto.randomUUID() as string): Library {
  const folders: Folder[] = []
  const notes: Note[] = []

  for (const [previous, edited, published] of choices(base.folders, local.folders, remote.folders)) {
    const folder = sameFolder(previous, edited) ? published : sameFolder(previous, published) ? edited : published ?? edited
    if (folder) folders.push(folder)
  }

  for (const [previous, edited, published] of choices(base.notes, local.notes, remote.notes)) {
    if (sameNote(previous, edited) || sameNote(edited, published)) {
      if (published) notes.push(published)
    } else if (sameNote(previous, published) || !published || !edited) {
      const note = edited ?? published
      if (note) notes.push(note)
    } else {
      const localDeleted = edited.deletedAt !== null
      const original = localDeleted ? edited : published
      const other = localDeleted ? published : edited
      notes.push(original)
      if (other.deletedAt === null) {
        const copy = {
          ...other,
          title: (other.title.trim() || 'Untitled note') + ' (conflict copy)',
          pinned: false,
          conflictOf: other.id,
        }
        // A previous PUT can commit even if the device loses its connection before receiving the response.
        const exists = [...remote.notes, ...local.notes].some(note =>
          note.conflictOf === other.id && sameNote({ ...copy, id: note.id }, note))
        if (!exists) notes.push({ ...copy, id: conflictId(other.id) })
      }
    }
  }

  const folderIds = new Set(folders.map(folder => folder.id))
  return { folders, notes: notes.map(note => note.folderId && !folderIds.has(note.folderId) ? { ...note, folderId: null } : note) }
}
