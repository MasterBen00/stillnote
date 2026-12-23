import { test } from 'node:test'
import assert from 'node:assert/strict'
import { applyMerge, chooseAll, compareNotes, mergeChoices, mergeSaved } from '../src/conflict.ts'
import { isNote, makeNote } from '../src/model.ts'
import { reconcileLibraries } from '../src/reconcile.ts'

const task = (id, text = id, checked = false) => ({ id, text, checked })
const original = { ...makeNote(null), title: 'Trip', body: 'one\ntwo\n\nthree', tasks: [task('a'), task('b'), task('c')], updatedAt: 50 }
const copyOf = patch => ({ ...original, id: 'copy', title: 'Trip (conflict copy)', conflictOf: original.id, ...patch })
const text = ({ title, body, tasks }) => ({ title, body, tasks })

test('taking one side reproduces that version without the conflict suffix', () => {
  const copy = copyOf({ title: 'Trip plan (conflict copy)', body: 'zero\none\n2\n\nthree\n', tasks: [task('c'), task('a', 'a', true), task('d')] })
  const comparison = compareNotes(original, copy)
  assert.deepEqual(mergeChoices(comparison, chooseAll(comparison, 'left')), text(original))
  assert.deepEqual(mergeChoices(comparison, chooseAll(comparison, 'right')), { ...text(copy), title: 'Trip plan' })
})

test('uses the names made by a real sync conflict', () => {
  const base = { ...original, title: '' }
  const library = note => ({ folders: [], notes: [note] })
  const { notes } = reconcileLibraries(library(base), library({ ...base, body: 'local' }), library({ ...base, body: 'remote' }))
  const comparison = compareNotes(notes[0], notes[1])
  assert.equal(comparison.title.same, true)
  assert.deepEqual(comparison.body.map(({ left, right }) => [left, right]), [['remote', 'local']])
})

test('lines can come from either side, both, or neither', () => {
  const comparison = compareNotes(original, copyOf({ body: 'one\n2\n\nthree\nfour' }))
  assert.deepEqual(comparison.body.map(row => [row.left, row.right, row.same]),
    [['one', 'one', true], ['two', '2', false], ['', '', true], ['three', 'three', true], [null, 'four', false]])
  const [, changed, , , added] = comparison.body
  const choices = chooseAll(comparison, 'left')
  choices[changed.key] = { left: true, right: true }
  choices[added.key] = { left: false, right: true }
  assert.equal(mergeChoices(comparison, choices).body, 'one\ntwo\n2\n\nthree\nfour')
  choices[changed.key] = { left: false, right: false }
  assert.equal(mergeChoices(comparison, choices).body, 'one\n\nthree\nfour')
})

test('checklist items pair by id, choose one state, and keep ids unique', () => {
  const comparison = compareNotes(original, copyOf({ tasks: [task('a', 'a', true), task('b', 'b edited'), task('x', 'new')] }))
  assert.deepEqual(comparison.tasks.map(row => [row.left?.id, row.right?.id, row.single]),
    [['a', 'a', true], ['b', 'b', true], ['c', undefined, false], [undefined, 'x', false]])

  const moved = compareNotes(original, copyOf({ tasks: [task('b', 'b edited'), task('a'), task('c')] }))
  const both = Object.fromEntries(moved.tasks.filter(row => !row.same).map(row => [row.key, { left: true, right: true }]))
  const merged = mergeChoices(moved, both)
  assert.ok(isNote({ ...original, ...merged }))
  assert.equal(merged.tasks.filter(item => item.text.startsWith('b')).length, 2)

  const separate = compareNotes(original, copyOf({ tasks: [task('z', 'a'), task('b'), task('c')] }))
  assert.equal(separate.tasks[0].same, true)
})

test('saving updates the original and only moves the copy to Trash', () => {
  const copy = copyOf({ body: 'changed' })
  const other = makeNote(null)
  const library = { folders: [], notes: [original, copy, other] }
  const comparison = compareNotes(original, copy)
  const merged = mergeChoices(comparison, chooseAll(comparison, 'right'))
  const saved = applyMerge(library, original, copy, merged, 20)
  assert.deepEqual(saved.notes[0], { ...original, body: 'changed', updatedAt: 51 })
  assert.deepEqual(saved.notes[1], { ...copy, deletedAt: 20, updatedAt: 51 })
  assert.equal(saved.notes[2], other)
  assert.equal(mergeSaved(saved, original, copy, merged), true)
  assert.equal(mergeSaved(library, original, copy, merged), false)

  const kept = applyMerge(library, original, copy, text(original), 20)
  assert.equal(kept.notes[0], original)
  assert.equal(kept.notes[1].deletedAt, 20)
})

test('saving changes nothing when either note was edited, trashed, or removed', () => {
  const copy = copyOf({ body: 'changed' })
  const merged = text(copy)
  for (const notes of [
    [{ ...original, body: 'newer' }, copy], [original, { ...copy, body: 'newer' }],
    [{ ...original, deletedAt: 9 }, copy], [original, { ...copy, deletedAt: 9 }], [copy], [original],
  ]) {
    const library = { folders: [], notes }
    assert.equal(applyMerge(library, original, copy, merged, 20), library)
  }
})

test('very large edits still compare and rebuild both sides', () => {
  const lines = name => Array.from({ length: 2500 }, (_, index) => name + index).join('\n')
  const left = { ...original, body: 'top\n' + lines('a') + '\nend' }
  const right = copyOf({ body: 'top\n' + lines('b') + '\nend' })
  const comparison = compareNotes(left, right)
  assert.equal(mergeChoices(comparison, chooseAll(comparison, 'left')).body, left.body)
  assert.equal(mergeChoices(comparison, chooseAll(comparison, 'right')).body, right.body)
})
