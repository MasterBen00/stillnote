import assert from 'node:assert/strict'
import { pbkdf2Sync } from 'node:crypto'
import { test } from 'node:test'
import { readFileSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import worker, { PasswordHasher } from '../worker/index.ts'

const migration = new URL('../migrations/0001_accounts.sql', import.meta.url)
const recordMigration = new URL('../migrations/0002_sync_records.sql', import.meta.url)

test('the password hasher matches PBKDF2-SHA256 at the full work factor', async () => {
  const password = 'portable hashing test password'
  const salt = '00112233445566778899aabbccddeeff'
  const request = new Request('https://password-hasher.internal/', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ password, salt }),
  })
  const result = await new PasswordHasher().fetch(request)
  assert.equal(await result.text(), pbkdf2Sync(password, Buffer.from(salt, 'hex'), 600_000, 32, 'sha256').toString('hex'))
})

function setup({ migrateRecords = true } = {}) {
  const sqlite = new DatabaseSync(':memory:')
  sqlite.exec(readFileSync(migration, 'utf8'))
  if (migrateRecords) sqlite.exec(readFileSync(recordMigration, 'utf8'))
  const hasher = new PasswordHasher()

  const env = {
    DB: {
      prepare(sql) {
        const statement = sqlite.prepare(sql)
        const makeBound = (values = []) => ({
          bind: (...next) => makeBound(next),
          first: async () => statement.get(...values) ?? null,
          all: async () => ({ results: statement.all(...values) }),
          allSync: () => ({ results: statement.all(...values) }),
          run: async () => ({ meta: { changes: Number(statement.run(...values).changes) } }),
        })
        return makeBound()
      },
      async batch(statements) {
        sqlite.exec('BEGIN IMMEDIATE')
        try {
          const result = statements.map(statement => statement.allSync())
          sqlite.exec('COMMIT')
          return result
        } catch (error) {
          sqlite.exec('ROLLBACK')
          throw error
        }
      },
    },
    ASSETS: { fetch: () => new Response('Stillnote') },
    PASSWORD_HASHER: { getByName: () => ({ fetch: (url, options) => hasher.fetch(new Request(url, options)) }) },
  }

  function request(path, { body, headers, method = body ? 'POST' : 'GET', cookie, user } = {}) {
    const requestHeaders = new Headers(headers)
    if (body) requestHeaders.set('Content-Type', 'application/json')
    if (cookie) requestHeaders.set('Cookie', cookie)
    if (user) requestHeaders.set('X-Stillnote-Account', user.id)
    return worker.fetch(new Request('https://stillnote.baniamin.com' + path, {
      method, headers: requestHeaders, body: body ? JSON.stringify(body) : undefined,
    }), env)
  }

  async function register(username, password = 'a safe pass phrase') {
    const response = await request('/api/register', { body: { username, password } })
    assert.equal(response.status, 201)
    assert.match(response.headers.get('set-cookie'), /HttpOnly; Secure; SameSite=Strict/)
    const { user } = await response.json()
    return { user, cookie: response.headers.get('set-cookie').split(';')[0] }
  }

  return { request, register, sqlite }
}

test('authentication is case-insensitive and uses revocable, uncached sessions', async () => {
  const { request, register, sqlite } = setup()
  const account = await register('River')
  const accountResponse = await request('/api/account', account)
  assert.equal(accountResponse.headers.get('cache-control'), 'no-store')
  assert.deepEqual(await accountResponse.json(), { user: account.user })
  assert.equal((await request('/api/register', { body: { username: 'rIvEr', password: 'another good password' } })).status, 409)
  assert.equal((await request('/api/login', { body: { username: 'river', password: 'not correct' } })).status, 401)
  const second = await request('/api/login', { body: { username: 'RIVER', password: 'a safe pass phrase' } })
  assert.equal(second.status, 200)
  assert.deepEqual(await second.json(), { user: account.user })
  const rawToken = account.cookie.split('=')[1]
  assert.equal(sqlite.prepare('SELECT token_hash FROM sessions WHERE token_hash = ?').get(rawToken), undefined)
  assert.equal((await request('/api/logout', { ...account, method: 'POST' })).status, 204)
  assert.equal((await request('/api/account', account)).status, 401)
})

function syncNote(id, body = '') {
  return { kind: 'note', id, value: { id, title: id, body, tasks: [], folderId: null, pinned: false, createdAt: 1, updatedAt: 1, deletedAt: null } }
}

test('migration preserves snapshots and bridges writes before old Workers finish rolling out', async () => {
  const { request, register, sqlite } = setup({ migrateRecords: false })
  const account = await register('river')
  const existing = { folders: [], notes: [syncNote('n', 'Original').value] }
  sqlite.prepare('INSERT INTO account_libraries VALUES (?, ?, ?)').run(account.user.id, 4, JSON.stringify(existing))
  sqlite.exec(readFileSync(recordMigration, 'utf8'))
  const getSync = async after => (await request('/api/sync?after=' + after, account)).json()
  assert.deepEqual(await getSync(0), { revision: 4, changes: [syncNote('n', 'Original')], next: null })
  sqlite.prepare('UPDATE account_libraries SET revision = ?, library = ? WHERE user_id = ?').run(5, JSON.stringify({ folders: [], notes: [] }), account.user.id)
  assert.deepEqual(await getSync(4), { revision: 5, changes: [{ kind: 'note', id: 'n', value: null }], next: null })
  assert.deepEqual(await (await request('/api/library', account)).json(), { revision: 5, library: { folders: [], notes: [] } })
  assert.equal((await request('/api/sync', { ...account, method: 'PUT', body: { revision: 5, changes: [syncNote('n', 'V2')] } })).status, 200)
  assert.throws(() => sqlite.prepare('UPDATE account_libraries SET revision = ?, library = ? WHERE user_id = ?')
    .run(6, JSON.stringify(existing), account.user.id), /revision/)
})

test('record sync paginates large libraries and bounds reads to the expected head', async () => {
  const { request, register, sqlite } = setup()
  const account = await register('river')
  const put = (revision, changes) => request('/api/sync', { ...account, method: 'PUT', body: { revision, changes } })
  const get = (after, cursor) => request('/api/sync?' + new URLSearchParams({ after, ...(cursor ? { cursor } : {}) }), account)
  for (let index = 0; index < 5; index++) {
    const saved = await put(index, [syncNote('n' + index, 'a'.repeat(650_000))])
    assert.equal(saved.status, 200)
    assert.deepEqual(await saved.json(), { revision: index + 1 })
  }
  assert.equal(sqlite.prepare('SELECT count(*) AS count FROM sync_records WHERE user_id = ?').get(account.user.id).count, 5)
  assert.equal((await request('/api/library', account)).status, 426)
  const first = await (await get(0)).json()
  assert.ok(first.next)
  assert.equal(first.revision, 5)
  const changes = [...first.changes]
  let cursor = first.next
  while (cursor) {
    const page = await (await get(0, cursor)).json()
    assert.equal(page.revision, 5)
    assert.equal(page.changes.length, 1)
    changes.push(...page.changes)
    cursor = page.next
  }
  assert.deepEqual(changes.map(change => change.id), ['n0', 'n1', 'n2', 'n3', 'n4'])
  await put(5, [syncNote('n5')])
  const stalePage = await get(0, first.next)
  assert.equal(stalePage.status, 409)
  assert.deepEqual(await stalePage.json(), { revision: 6 })
  assert.deepEqual(await (await get(5)).json(), { revision: 6, changes: [syncNote('n5')], next: null })
})

test('record sync atomically rejects stale writes and isolates users', async () => {
  const { request, register } = setup()
  const first = await register('river')
  const second = await register('forest')
  const put = note => request('/api/sync', { ...first, method: 'PUT', body: { revision: 0, changes: [note] } })
  const writes = await Promise.all([put(syncNote('first')), put(syncNote('second'))])
  assert.deepEqual(writes.map(result => result.status).sort(), [200, 409])
  const current = await (await request('/api/sync?after=0', first)).json()
  assert.equal(current.revision, 1)
  assert.equal(current.changes.length, 1)
  assert.equal((await request('/api/sync?after=0', { ...first, user: second.user })).status, 401)
  assert.deepEqual(await (await request('/api/sync?after=0', second)).json(), { revision: 0, changes: [], next: null })
})

test('sync protects account boundaries and rejects stale writes without losing server notes', async () => {
  const { request, register } = setup()
  const first = await register('river')
  const second = await register('forest')
  const library = { notes: [], folders: [{ id: 'folder', name: 'Only river' }] }
  const empty = { notes: [], folders: [] }

  assert.equal((await request('/api/library', { cookie: first.cookie })).status, 401)
  assert.equal((await request('/api/library', { cookie: first.cookie, user: second.user })).status, 401)
  assert.deepEqual(await (await request('/api/library', first)).json(), { revision: 0, library: empty })

  const update = await request('/api/library', { ...first, method: 'PUT', body: { revision: 0, library } })
  assert.equal(update.status, 200)
  assert.deepEqual(await update.json(), { revision: 1, library })
  const stale = await request('/api/library', { ...first, method: 'PUT', body: { revision: 0, library: empty } })
  assert.equal(stale.status, 409)
  assert.deepEqual(await stale.json(), { revision: 1, library })
  assert.deepEqual(await (await request('/api/library', second)).json(), { revision: 0, library: empty })
})

test('unsafe origins and invalid libraries cannot alter account data', async () => {
  const { request, register } = setup()
  const account = await register('river')
  const source = { ...account, method: 'PUT', body: { revision: 0, library: { folders: [], notes: [] } } }
  assert.equal((await request('/api/library', { ...source, headers: { Origin: 'https://other.baniamin.com' } })).status, 403)
  assert.equal((await request('/api/library', { ...source, body: { revision: 0, library: { folders: [], notes: [null] } } })).status, 400)
  assert.equal((await request('/api/library', { ...source, body: { revision: 0, library: { folders: [], notes: [] } }, headers: { 'Content-Length': '2000000' } })).status, 413)
  assert.equal((await request('/api/library', { ...source, headers: { Origin: 'https://stillnote.baniamin.com' } })).status, 200)
  assert.equal((await request('/')).status, 200)
})

test('the username throttle expires and protects passwords before hashing', async () => {
  const { request, register, sqlite } = setup()
  await register('river')
  sqlite.prepare("UPDATE auth_limits SET attempts = 12 WHERE key = 'name:river'").run()
  const credentials = { body: { username: 'River', password: 'a safe pass phrase' } }
  const blocked = await request('/api/login', credentials)
  assert.equal(blocked.status, 429)
  assert.equal(blocked.headers.get('retry-after'), '900')
  sqlite.prepare("UPDATE auth_limits SET resets_at = 0 WHERE key = 'name:river'").run()
  assert.equal((await request('/api/login', credentials)).status, 200)
})
