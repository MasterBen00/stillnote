import { test } from 'node:test'
import assert from 'node:assert/strict'
import * as model from '../src/model.ts'
const { emptyLibrary, makeNote, searchNotes, noteMarkdown, exportBackup, readBackup, mergeBackup } = model

test('using a checklist as a template creates a fresh note and unchecked items in the same order', () => {
  const original = { ...makeNote('folder'), title: 'Packing', body: 'Carry on', pinned: true, conflictOf: 'old', tasks: [
    { id: 'a', text: 'Passport', checked: true }, { id: 'b', text: 'Charger', checked: false },
  ] }
  const copy = model.makeChecklistFromTemplate(original)
  assert.notEqual(copy.id, original.id)
  assert.equal(copy.folderId, original.folderId)
  assert.equal(copy.title, original.title)
  assert.equal(copy.body, original.body)
  assert.equal(copy.pinned, false)
  assert.equal(copy.conflictOf, undefined)
  assert.deepEqual(copy.tasks.map(({ text, checked }) => [text, checked]), [['Passport', false], ['Charger', false]])
  assert.ok(copy.tasks.every(task => !original.tasks.some(item => item.id === task.id)))
  assert.equal(original.tasks[0].checked, true)
})

test('search finds accents, body content and checklists, and excludes trash', () => {
  const first = { ...makeNote(null), title: 'Café', body: 'Review draft', tasks: [{ id: 't', text: 'Buy tea', checked: true }] }
  const trash = { ...makeNote(null), title: 'cafe draft tea', deletedAt: 10 }
  assert.deepEqual(searchNotes([first, trash], 'CAFE draft tea'), [first])
  assert.deepEqual(searchNotes([first, trash], 'unknown'), [])
})

test('search treats Bengali conjuncts with and without join controls alike', () => {
  const first = { ...makeNote(null), title: 'লক্ষ্য', body: 'বন্ধু' }
  const second = { ...makeNote(null), title: 'লক্ষ\u200D্য', tasks: [{ id: 't', text: 'বন্\u200Cধু', checked: false }] }
  for (const query of ['লক্ষ্য বন্ধু', 'লক্ষ\u200C্য বন্\u200Dধু']) {
    assert.deepEqual(searchNotes([first, second], query), [first, second])
  }
  assert.deepEqual(searchNotes([second], 'বন্ধা'), [])
})

test('backup restores content and rejects invalid or ambiguous input', () => {
  const library = { folders: [{ id: 'work', name: 'Work' }], notes: [{ ...makeNote('work'), title: 'Release', body: 'Ship it', tasks: [{ id: 't', text: 'Review', checked: true }] }] }
  assert.deepEqual(readBackup(exportBackup(library)), library)
  assert.deepEqual(mergeBackup(emptyLibrary(), library), library)
  assert.throws(() => readBackup('{"version":8,"folders":[],"notes":[]}'))
  assert.throws(() => readBackup(exportBackup({ ...library, folders: [] })))
  assert.throws(() => readBackup(exportBackup({ ...library, notes: [...library.notes, ...library.notes] })))
})

test('merging a backup adds missing data and keeps newer local edits', () => {
  const old = { ...makeNote(null), title: 'Old', updatedAt: 1 }
  const current = { ...old, title: 'Current', updatedAt: 2 }
  const extra = { ...makeNote(null), title: 'Recovered' }
  assert.deepEqual(mergeBackup({ folders: [], notes: [current] }, { folders: [], notes: [old, extra] }).notes, [current, extra])
})

test('Markdown exports note text and checked and unchecked tasks', () => {
  const note = { ...makeNote(null), title: 'Shopping', body: 'For dinner', tasks: [{ id: '1', text: 'Tomatoes', checked: true }, { id: '2', text: 'Bread', checked: false }] }
  assert.equal(noteMarkdown(note), '# Shopping\n\nFor dinner\n\n- [x] Tomatoes\n- [ ] Bread\n')
})
