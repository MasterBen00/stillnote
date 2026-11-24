import { test } from 'node:test'
import assert from 'node:assert/strict'
import { reconcileLibraries } from '../src/reconcile.ts'
import { makeNote } from '../src/model.ts'

const note = { ...makeNote(null), title: 'Original' }
const library = (...notes) => ({ notes, folders: [] })

test('combines independent changes and respects remote deletion against untouched local notes', () => {
  const other = { ...makeNote(null), title: 'Another note' }
  const local = { ...note, title: 'Changed on phone' }
  const remote = { ...other, deletedAt: 100 }
  assert.deepEqual(reconcileLibraries(library(note, other), library(local, other), library(note, remote)).notes, [local, remote])
})

test('preserves both copies of conflicting edits and merges identical edits once', () => {
  const local = { ...note, title: 'Laptop change' }
  const remote = { ...note, title: 'Phone change' }
  const merged = reconcileLibraries(library(note), library(local), library(remote))
  assert.deepEqual(merged.notes.map(item => item.title), ['Phone change', 'Laptop change (conflict copy)'])
  assert.notEqual(merged.notes[0].id, merged.notes[1].id)
  assert.equal(reconcileLibraries(library(note), library(local), library(local)).notes.length, 1)
})

test('keeps active text if deletion and an edit conflict', () => {
  const local = { ...note, deletedAt: 100 }
  const remote = { ...note, body: 'Keep these changes' }
  const merged = reconcileLibraries(library(note), library(local), library(remote))
  assert.equal(merged.notes[0].deletedAt, 100)
  assert.equal(merged.notes[1].body, 'Keep these changes')
  assert.equal(merged.notes[1].deletedAt, null)
})

test('a conflict saved before a dropped sync response is not copied again', () => {
  const local = { ...note, title: 'Laptop change' }
  const remote = { ...note, title: 'Phone change' }
  const received = reconcileLibraries(library(note), library(local), library(remote))
  assert.deepEqual(reconcileLibraries(library(note), library(local), received), received)
})

test('keeps two different new notes when importing a local library', () => {
  const local = { ...makeNote(null), title: 'Local' }
  const remote = { ...makeNote(null), title: 'Remote' }
  assert.deepEqual(reconcileLibraries(library(), library(local), library(remote)).notes, [remote, local])
})
