export interface Task { id: string; text: string; checked: boolean }
export interface Folder { id: string; name: string }
export interface Note {
  id: string
  title: string
  body: string
  tasks: Task[]
  folderId: string | null
  pinned: boolean
  createdAt: number
  updatedAt: number
  deletedAt: number | null
  conflictOf?: string
}
export interface Library { folders: Folder[]; notes: Note[] }

export function emptyLibrary(): Library {
  return { folders: [], notes: [] }
}

export function makeNote(folderId: string | null): Note {
  const now = Date.now()
  return { id: crypto.randomUUID(), title: '', body: '', tasks: [], folderId, pinned: false, createdAt: now, updatedAt: now, deletedAt: null }
}

export function makeChecklistFromTemplate(note: Note): Note {
  return {
    ...makeNote(note.folderId),
    title: note.title,
    body: note.body,
    tasks: note.tasks.map(task => ({ id: crypto.randomUUID(), text: task.text, checked: false })),
  }
}

function normalize(value: string): string {
  // Strip accents from Latin letters without stripping dependent vowels from other scripts.
  return value.toLowerCase().normalize('NFD')
    .replace(/[\u200C\u200D]/g, '')
    .replace(/(\p{Script=Latin})\p{Mark}+/gu, '$1')
    .normalize('NFC').trim()
}

export function searchNotes(notes: Note[], query: string, includeTrash = false): Note[] {
  const terms = normalize(query).split(/\s+/).filter(Boolean)
  return notes.filter(note => {
    if ((note.deletedAt !== null) !== includeTrash) return false
    if (!terms.length) return true
    const content = normalize([note.title, note.body, ...note.tasks.map(task => task.text)].join(' '))
    return terms.every(term => content.includes(term))
  }).sort((a, b) => b.updatedAt - a.updatedAt)
}

export function noteMarkdown(note: Note): string {
  const tasks = note.tasks.map(task => '- [' + (task.checked ? 'x' : ' ') + '] ' + task.text)
  return ['# ' + (note.title.trim() || 'Untitled note'), note.body.trim(), tasks.join('\n')].filter(Boolean).join('\n\n') + '\n'
}

export function exportBackup(library: Library): string {
  return JSON.stringify({ version: 1, exportedAt: new Date().toISOString(), ...library }, null, 2)
}

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function id(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0
}

function date(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= 8.64e15
}

function unique(items: { id: string }[]): boolean {
  return new Set(items.map(item => item.id)).size === items.length
}

export function isFolder(value: unknown): value is Folder {
  return record(value) && id(value.id) && id(value.name)
}

function isTask(value: unknown): value is Task {
  return record(value) && id(value.id) && typeof value.text === 'string' && typeof value.checked === 'boolean'
}

export function isNote(value: unknown): value is Note {
  return record(value) && id(value.id) && typeof value.title === 'string' && typeof value.body === 'string'
    && typeof value.pinned === 'boolean' && (value.folderId === null || id(value.folderId))
    && date(value.createdAt) && date(value.updatedAt) && (value.deletedAt === null || date(value.deletedAt))
    && (value.conflictOf === undefined || id(value.conflictOf))
    && Array.isArray(value.tasks) && value.tasks.every(isTask) && unique(value.tasks)
}

export function readBackup(input: string): Library {
  const data: unknown = JSON.parse(input)
  if (!record(data) || data.version !== 1 || !Array.isArray(data.folders) || !Array.isArray(data.notes)
    || !data.folders.every(isFolder) || !data.notes.every(isNote)
    || !unique(data.folders) || !unique(data.notes)) {
    throw new Error('Choose a valid Stillnote backup file.')
  }
  const folderIds = new Set(data.folders.map(folder => folder.id))
  if (data.notes.some(note => note.folderId !== null && !folderIds.has(note.folderId))) {
    throw new Error('The backup contains a note with a missing folder.')
  }
  return { folders: data.folders, notes: data.notes }
}

export function mergeBackup(current: Library, backup: Library): Library {
  const folders = new Map(current.folders.map(folder => [folder.id, folder]))
  const notes = new Map(current.notes.map(note => [note.id, note]))
  for (const folder of backup.folders) {
    if (!folders.has(folder.id)) folders.set(folder.id, folder)
  }
  for (const note of backup.notes) {
    const local = notes.get(note.id)
    if (!local || note.updatedAt > local.updatedAt) notes.set(note.id, note)
  }
  return { folders: [...folders.values()], notes: [...notes.values()] }
}
