import { emptyLibrary, readBackup, type Library } from '../src/model.ts'
import { HttpError, jsonObject, record, response } from './http.ts'
import type { Env } from './types.ts'

const libraryBytes = 1_800_000
const encoder = new TextEncoder()

interface LibraryRow {
  revision: number
  library: string
}

interface Snapshot {
  revision: number
  library: Library
}

async function currentLibrary(env: Env, userId: string): Promise<Snapshot> {
  const row = await env.DB.prepare('SELECT revision, library FROM account_libraries WHERE user_id = ?')
    .bind(userId).first<LibraryRow>()
  return row
    ? { revision: row.revision, library: JSON.parse(row.library) as Library }
    : { revision: 0, library: emptyLibrary() }
}

function validateLibrary(input: unknown): Library {
  if (!record(input)) throw new HttpError(400, 'The library is invalid.')
  try {
    const { folders, notes } = readBackup(JSON.stringify({ version: 1, folders: input.folders, notes: input.notes }))
    // Keep only the note model fields through validation and persistence.
    return {
      folders: folders.map(({ id, name }) => ({ id, name })),
      notes: notes.map(({ id, title, body, tasks, folderId, pinned, createdAt, updatedAt, deletedAt, conflictOf }) => ({
        id, title, body, tasks: tasks.map(({ id, text, checked }) => ({ id, text, checked })),
        folderId, pinned, createdAt, updatedAt, deletedAt, ...(conflictOf ? { conflictOf } : {}),
      })),
    }
  } catch {
    throw new HttpError(400, 'The library contains an invalid note or folder.')
  }
}

export async function libraryResponse(request: Request, env: Env, userId: string): Promise<Response> {
  if (request.method === 'GET') return response(await currentLibrary(env, userId))

  const payload = await jsonObject(request, libraryBytes)
  const revision = payload.revision
  if (typeof revision !== 'number' || !Number.isSafeInteger(revision) || revision < 0 || revision === Number.MAX_SAFE_INTEGER) {
    throw new HttpError(400, 'The library revision is invalid.')
  }
  const library = validateLibrary(payload.library)
  const serialized = JSON.stringify(library)
  if (encoder.encode(serialized).byteLength > libraryBytes) {
    throw new HttpError(413, 'This library is too large to sync.')
  }

  // SQL decides whether the caller's revision is still current, in one write.
  const written = revision === 0
    ? await env.DB.prepare(`
      INSERT INTO account_libraries (user_id, revision, library)
      VALUES (?, 1, ?) ON CONFLICT (user_id) DO NOTHING RETURNING revision
    `).bind(userId, serialized).first<{ revision: number }>()
    : await env.DB.prepare(`
      UPDATE account_libraries SET revision = revision + 1, library = ?
      WHERE user_id = ? AND revision = ? RETURNING revision
    `).bind(serialized, userId, revision).first<{ revision: number }>()
  return written
    ? response({ revision: written.revision, library })
    : response(await currentLibrary(env, userId), 409)
}
