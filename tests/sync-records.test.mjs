import { test } from 'node:test'
import assert from 'node:assert/strict'
import { applyChanges, diffLibraries, splitChanges } from '../src/sync-records.ts'
import { makeNote } from '../src/model.ts'

test('downloads and uploads only changed records and retains tombstones', () => {
  const unchanged = makeNote(null)
  const removed = makeNote(null)
  const folder = { id: 'folder', name: 'Projects' }
  const note = { ...makeNote(folder.id), title: 'New note' }
  const base = { folders: [], notes: [unchanged, removed] }
  const after = { folders: [folder], notes: [unchanged, note] }
  const changes = diffLibraries(base, after)
  assert.deepEqual(changes.map(change => [change.kind, change.id, change.value === null]), [
    ['folder', folder.id, false], ['note', removed.id, true], ['note', note.id, false],
  ])
  assert.deepEqual(applyChanges(base, changes), after)
})

test('a library above the old cap splits into independently bounded batches', () => {
  const base = { folders: [], notes: [] }
  const next = { folders: [], notes: Array.from({ length: 35 }, () => ({ ...makeNote(null), body: 'x'.repeat(60_000) })) }
  const diff = diffLibraries(base, next)
  const { batches, oversized } = splitChanges(diff)
  assert.equal(oversized.length, 0)
  assert.ok(batches.length > 1)
  assert.ok(batches.every(batch => batch.length <= 30 && Buffer.byteLength(JSON.stringify({ revision: 1, changes: batch })) <= 1_900_000))
  assert.deepEqual(batches.flat(), diff)
})

test('one large note stays local without blocking other edits', () => {
  const small = { ...makeNote(null), title: 'Keep syncing' }
  const huge = { ...makeNote(null), body: 'অ'.repeat(650_000) }
  const diff = diffLibraries({ folders: [], notes: [] }, { folders: [], notes: [huge, small] })
  const { batches, oversized } = splitChanges(diff)
  assert.deepEqual(oversized.map(change => change.id), [huge.id])
  assert.deepEqual(batches.flat().map(change => change.id), [small.id])
})

test('a large record below the per-note limit gets its own nonempty request', () => {
  const note = { ...makeNote(null), body: 'x'.repeat(900_000) }
  const diff = diffLibraries({ folders: [], notes: [] }, { folders: [], notes: [note] })
  assert.deepEqual(splitChanges(diff), { batches: [diff], oversized: [] })
})
