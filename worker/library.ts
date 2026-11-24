import { emptyLibrary, isFolder, isNote, readBackup, type Folder, type Library, type Note } from '../src/model.ts'
import { HttpError, jsonObject, record, response } from './http.ts'
import type { Env } from './types.ts'

const batchBytes = 1_900_000
const recordBytes = 1_800_000
const pageBytes = 700_000
const pageRecords = 30
const encoder = new TextEncoder()

type Change =
  | { kind: 'folder'; id: string; value: Folder | null }
  | { kind: 'note'; id: string; value: Note | null }

interface Cursor {
  head: number
  changedAt: number
  rowId: number
}

interface PageRow {
  head: number
  candidates: number
  changed_at: number | null
  row_id: number | null
  kind: Change['kind'] | null
  item_id: string | null
  value: string | null
}

interface Snapshot {
  revision: number
  library: Library
}

interface Head {
  revision: number
  write_id: string
}

function validRevision(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 && value < Number.MAX_SAFE_INTEGER
}

function requestedRevision(value: unknown): number {
  if (!validRevision(value)) throw new HttpError(400, 'The library revision is invalid.')
  return value
}

function parseCursor(source: string, after: number): Cursor {
  let value: unknown
  try {
    value = JSON.parse(source)
  } catch {
    throw new HttpError(400, 'The sync cursor is invalid.')
  }
  if (!Array.isArray(value) || value.length !== 4 || value[0] !== after
    || !validRevision(value[1]) || !validRevision(value[2]) || !validRevision(value[3])
    || value[2] <= after || value[2] > value[1] || value[3] < 1) {
    throw new HttpError(400, 'The sync cursor is invalid.')
  }
  return { head: value[1], changedAt: value[2], rowId: value[3] }
}

function cleanFolder({ id, name }: Folder): Folder {
  return { id, name }
}

function cleanNote({ id, title, body, tasks, folderId, pinned, createdAt, updatedAt, deletedAt, conflictOf }: Note): Note {
  return {
    id, title, body, tasks: tasks.map(({ id, text, checked }) => ({ id, text, checked })),
    folderId, pinned, createdAt, updatedAt, deletedAt, ...(conflictOf ? { conflictOf } : {}),
  }
}

function validateLibrary(input: unknown): Library {
  if (!record(input)) throw new HttpError(400, 'The library is invalid.')
  try {
    const { folders, notes } = readBackup(JSON.stringify({ version: 1, folders: input.folders, notes: input.notes }))
    return { folders: folders.map(cleanFolder), notes: notes.map(cleanNote) }
  } catch {
    throw new HttpError(400, 'The library contains an invalid note or folder.')
  }
}

function validateChange(input: unknown): Change {
  if (!record(input) || (input.kind !== 'folder' && input.kind !== 'note')
    || typeof input.id !== 'string' || !input.id.trim()) {
    throw new HttpError(400, 'The sync request contains an invalid note or folder ID.')
  }
  const { kind, id, value } = input
  if (value === null) return { kind, id, value }
  if (!record(value) || value.id !== id) throw new HttpError(400, 'The sync record is invalid.')
  if (kind === 'folder' && isFolder(value)) return { kind, id, value: cleanFolder(value) }
  // A folder and its note can travel in different batches. Validate the note's shape independently.
  if (kind === 'note' && isNote(value)) return { kind, id, value: cleanNote(value) }
  throw new HttpError(400, 'The sync record is invalid.')
}

async function readPage(env: Env, userId: string, after: number, cursor?: Cursor) {
  // The head and records are read in one SQL statement. Bound both record count and response bytes.
  const { results } = await env.DB.prepare(
    'WITH head AS (SELECT COALESCE((SELECT revision FROM sync_heads WHERE user_id = ?1), 0) AS revision), ' +
    'candidates AS (' +
      'SELECT r.revision AS changed_at, r.rowid AS row_id, ' +
      'COALESCE(length(CAST(r.value AS BLOB)), 4) + 6 * length(CAST(r.item_id AS BLOB)) + 48 AS record_size ' +
      'FROM sync_records AS r, head WHERE r.user_id = ?1 AND r.revision > ?2 AND ' +
      '(?3 IS NULL OR head.revision = ?3) AND (r.revision, r.rowid) > (?4, ?5) ' +
      'ORDER BY r.revision, r.rowid LIMIT ?6' +
    '), sized AS (' +
      'SELECT *, row_number() OVER page_order AS position, ' +
      'sum(record_size) OVER page_order AS bytes ' +
      'FROM candidates WINDOW page_order AS (ORDER BY changed_at, row_id ROWS UNBOUNDED PRECEDING)' +
    ') SELECT head.revision AS head, (SELECT count(*) FROM candidates) AS candidates, ' +
    'sized.changed_at, sized.row_id, r.kind, r.item_id, r.value FROM head ' +
    'LEFT JOIN sized ON sized.position <= ?7 AND (sized.bytes <= ?8 OR sized.position = 1) ' +
    'LEFT JOIN sync_records AS r ON r.rowid = sized.row_id ' +
    'ORDER BY sized.changed_at, sized.row_id',
  ).bind(userId, after, cursor?.head ?? null, cursor?.changedAt ?? after, cursor?.rowId ?? 0,
    pageRecords + 1, pageRecords, pageBytes).all<PageRow>()

  const first = results[0]!
  const revision = first.head
  const conflict = cursor !== undefined && cursor.head !== revision
  const changes: string[] = []
  let last: PageRow | undefined
  for (const row of results) {
    if (row.kind === null || row.item_id === null || row.row_id === null) continue
    // D1 checks json_valid(value) at write time. Reuse it without parsing and serializing note bodies again.
    changes.push('{"kind":' + JSON.stringify(row.kind) + ',"id":' + JSON.stringify(row.item_id) + ',"value":' + (row.value ?? 'null') + '}')
    last = row
  }
  const next = last && first.candidates > changes.length ? JSON.stringify([after, revision, last.changed_at, last.row_id]) : null
  return { revision, changes, next, conflict }
}

function serializedGroups(changes: Change[]): string[] {
  const groups: string[] = []
  let parts: string[] = []
  let size = 2
  for (const change of changes) {
    const part = JSON.stringify(change)
    const bytes = encoder.encode(part).byteLength
    if (bytes > recordBytes) throw new HttpError(413, 'This note or folder is too large to sync.')
    if (parts.length && size + bytes + 1 > batchBytes) {
      groups.push('[' + parts.join(',') + ']')
      parts = []
      size = 2
    }
    if (parts.length) size++
    parts.push(part)
    size += bytes
  }
  if (parts.length) groups.push('[' + parts.join(',') + ']')
  return groups
}

async function writeChanges(env: Env, userId: string, revision: number, changes: Change[]) {
  const headQuery = env.DB.prepare('SELECT revision, write_id FROM sync_heads WHERE user_id = ?').bind(userId)
  if (!changes.length) {
    const current = (await headQuery.first<Head>())?.revision ?? 0
    return { revision: current, conflict: current !== revision }
  }

  const writeId = crypto.randomUUID()
  const advance = revision === 0
    ? env.DB.prepare('INSERT INTO sync_heads (user_id, revision, write_id) VALUES (?, 1, ?) ON CONFLICT (user_id) DO NOTHING')
      .bind(userId, writeId)
    : env.DB.prepare('UPDATE sync_heads SET revision = revision + 1, write_id = ? WHERE user_id = ? AND revision = ?')
      .bind(writeId, userId, revision)
  const writes = serializedGroups(changes).map(group => env.DB.prepare(
    'INSERT INTO sync_records (user_id, kind, item_id, revision, value) ' +
    "SELECT h.user_id, item.value ->> '$.kind', item.value ->> '$.id', h.revision, item.value ->> '$.value' " +
    'FROM sync_heads AS h, json_each(?3) AS item WHERE h.user_id = ?1 AND h.write_id = ?2 ' +
    'ON CONFLICT (user_id, kind, item_id) DO UPDATE SET revision = excluded.revision, value = excluded.value',
  ).bind(userId, writeId, group))

  // Only statements carrying this request's winning token can change records in the atomic batch.
  const batch = await env.DB.batch<Head>([advance, ...writes, headQuery])
  const head = batch.at(-1)?.results[0]
  return { revision: head?.revision ?? 0, conflict: head?.write_id !== writeId }
}

export async function syncResponse(request: Request, url: URL, env: Env, userId: string): Promise<Response> {
  if (request.method === 'GET') {
    const rawAfter = url.searchParams.get('after') ?? '0'
    if (!/^\d+$/.test(rawAfter)) throw new HttpError(400, 'The library revision is invalid.')
    const after = requestedRevision(Number(rawAfter))
    const rawCursor = url.searchParams.get('cursor')
    const cursor = rawCursor === null ? undefined : parseCursor(rawCursor, after)
    const { revision, changes, next, conflict } = await readPage(env, userId, after, cursor)
    if (conflict) return response({ revision }, 409)
    return new Response('{"revision":' + revision + ',"changes":[' + changes.join(',') + '],"next":' + JSON.stringify(next) + '}', {
      headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' },
    })
  }

  const payload = await jsonObject(request, batchBytes)
  const revision = requestedRevision(payload.revision)
  if (!Array.isArray(payload.changes) || payload.changes.length > pageRecords) {
    throw new HttpError(400, 'Send at most 30 notes or folders per sync request.')
  }
  const changes = payload.changes.map(validateChange)
  const keys = new Set(changes.map(change => change.kind + ':' + change.id))
  if (keys.size !== changes.length) throw new HttpError(400, 'A sync request cannot repeat the same note or folder.')
  const result = await writeChanges(env, userId, revision, changes)
  return response({ revision: result.revision }, result.conflict ? 409 : 200)
}

async function legacySnapshot(env: Env, userId: string): Promise<Snapshot> {
  // Cached v1 clients can only represent the old single-document limit.
  // Read only present records, and bound bytes in SQL before returning any larger account.
  const { results } = await env.DB.prepare(
    'WITH head AS (SELECT COALESCE((SELECT revision FROM sync_heads WHERE user_id = ?1), 0) AS revision), ' +
    'size AS (SELECT COALESCE(sum(length(CAST(value AS BLOB)) + 1), 0) AS bytes ' +
      'FROM sync_records WHERE user_id = ?1 AND value IS NOT NULL) ' +
    'SELECT head.revision, size.bytes, r.kind, r.value FROM head, size ' +
    'LEFT JOIN sync_records AS r ON size.bytes <= ?2 AND r.user_id = ?1 AND r.value IS NOT NULL ' +
    'ORDER BY r.rowid',
  ).bind(userId, recordBytes - 25).all<{ revision: number; bytes: number; kind: Change['kind'] | null; value: string | null }>()
  const first = results[0]!
  if (first.bytes > recordBytes - 25) throw new HttpError(426, 'Update Stillnote to sync this larger library.')
  const library = emptyLibrary()
  for (const row of results) {
    if (row.value === null) continue
    if (row.kind === 'folder') library.folders.push(JSON.parse(row.value) as Folder)
    else library.notes.push(JSON.parse(row.value) as Note)
  }
  return { revision: first.revision, library }
}

function snapshotChanges(previous: Library, next: Library): Change[] {
  const changes: Change[] = []
  function collect<K extends Change['kind']>(kind: K, before: Extract<Change, { kind: K }>['value'][], after: Extract<Change, { kind: K }>['value'][]) {
    const remaining = new Map(before.flatMap(value => value ? [[value.id, value]] : []))
    for (const value of after) {
      if (!value) continue
      const old = remaining.get(value.id)
      remaining.delete(value.id)
      if (!old || JSON.stringify(old) !== JSON.stringify(value)) changes.push({ kind, id: value.id, value } as Change)
    }
    for (const id of remaining.keys()) changes.push({ kind, id, value: null } as Change)
  }
  collect('folder', previous.folders, next.folders)
  collect('note', previous.notes, next.notes)
  return changes
}

export async function libraryResponse(request: Request, env: Env, userId: string): Promise<Response> {
  if (request.method === 'GET') return response(await legacySnapshot(env, userId))

  const payload = await jsonObject(request, recordBytes)
  const revision = requestedRevision(payload.revision)
  const library = validateLibrary(payload.library)
  const current = await legacySnapshot(env, userId)
  if (current.revision !== revision) return response(current, 409)
  const result = await writeChanges(env, userId, revision, snapshotChanges(current.library, library))
  return result.conflict ? response(await legacySnapshot(env, userId), 409) : response({ revision: result.revision, library })
}
