import { test } from 'node:test'
import assert from 'node:assert/strict'
import { emptyLibrary, makeNote, searchNotes, noteMarkdown, exportBackup, readBackup, mergeBackup } from '../src/model.ts'

test('search finds accents, body content and checklists, and excludes trash', () => {
  const first = { ...makeNote(null), title: 'Café', body: 'Review draft', tasks: [{ id: 't', text: 'Buy tea', checked: true }] }
  const trash = { ...makeNote(null), title: 'cafe draft tea', deletedAt: 10 }
  assert.deepEqual(searchNotes([first, trash], 'CAFE draft tea'), [first])
  assert.deepEqual(searchNotes([first, trash], 'unknown'), [])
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
