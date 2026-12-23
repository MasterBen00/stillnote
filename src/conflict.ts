import type { Library, Note, Task } from './model.ts'
import { sameNote } from './reconcile.ts'

export interface Row<T> {
  key: string
  left: T | null
  right: T | null
  same: boolean
  /** Two versions of one thing, so only one side can be kept. */
  single: boolean
}
export interface Comparison { title: Row<string>; body: Row<string>[]; tasks: Row<Task>[] }
export type Choices = Record<string, { left: boolean; right: boolean }>
export type MergedText = Pick<Note, 'title' | 'body' | 'tasks'>

const suffix = ' (conflict copy)'
const maxCells = 4_000_000

/** Longest common subsequence as matching index pairs. Very large edits fall back to one changed block. */
function matches(left: string[], right: string[]): [number, number][] {
  const pairs: [number, number][] = []
  let start = 0
  while (start < left.length && start < right.length && left[start] === right[start]) pairs.push([start, start++])
  let leftEnd = left.length
  let rightEnd = right.length
  const tail: [number, number][] = []
  while (leftEnd > start && rightEnd > start && left[leftEnd - 1] === right[rightEnd - 1]) tail.push([--leftEnd, --rightEnd])

  const rows = leftEnd - start
  const width = rightEnd - start + 1
  if (rows && width > 1 && rows * width <= maxCells) {
    const lengths = new Uint32Array((rows + 1) * width)
    const at = (row: number, column: number) => lengths[row * width + column] ?? 0
    for (let row = rows - 1; row >= 0; row--) {
      for (let column = width - 2; column >= 0; column--) {
        lengths[row * width + column] = left[start + row] === right[start + column]
          ? at(row + 1, column + 1) + 1 : Math.max(at(row + 1, column), at(row, column + 1))
      }
    }
    for (let row = 0, column = 0; row < rows && column < width - 1;) {
      if (left[start + row] === right[start + column]) pairs.push([start + row++, start + column++])
      else if (at(row + 1, column) >= at(row, column + 1)) row++
      else column++
    }
  }
  return [...pairs, ...tail.reverse()]
}

function align<T>(left: T[], right: T[], leftKeys: string[], rightKeys: string[], pairGaps: boolean) {
  const rows: [T | null, T | null][] = []
  let row = 0
  let column = 0
  for (const [nextLeft, nextRight] of [...matches(leftKeys, rightKeys), [left.length, right.length] as const]) {
    const before = left.slice(row, nextLeft)
    const after = right.slice(column, nextRight)
    if (pairGaps) {
      for (let index = 0; index < Math.max(before.length, after.length); index++) rows.push([before[index] ?? null, after[index] ?? null])
    } else {
      rows.push(...before.map((item): [T, null] => [item, null]), ...after.map((item): [null, T] => [null, item]))
    }
    if (nextLeft < left.length) rows.push([left[nextLeft] ?? null, right[nextRight] ?? null])
    row = nextLeft + 1
    column = nextRight + 1
  }
  return rows
}

function copyTitle(original: Note, copy: Note) {
  const title = copy.title.endsWith(suffix) ? copy.title.slice(0, -suffix.length) : copy.title
  // An untitled note gets a placeholder name when its conflict copy is made.
  return title === 'Untitled note' && !original.title.trim() ? original.title : title
}

function taskKeys(tasks: Task[], others: Task[]) {
  const shared = new Set(others.map(task => task.id))
  return tasks.map(task => shared.has(task.id) ? 'id:' + task.id : 'text:' + task.text)
}

function sameTask(left: Task | null, right: Task | null) {
  return Boolean(left && right && left.text === right.text && left.checked === right.checked)
}

export function compareNotes(original: Note, copy: Note): Comparison {
  const title = copyTitle(original, copy)
  const [before, after] = [original.body, copy.body].map(body => body ? body.split('\n') : []) as [string[], string[]]
  return {
    title: { key: 'title', left: original.title, right: title, same: original.title === title, single: true },
    body: align(before, after, before, after, true).map(([left, right], index) =>
      ({ key: 'body-' + index, left, right, same: left === right, single: false })),
    tasks: align(original.tasks, copy.tasks, taskKeys(original.tasks, copy.tasks), taskKeys(copy.tasks, original.tasks), false)
      .map(([left, right], index) =>
        ({ key: 'task-' + index, left, right, same: sameTask(left, right), single: left !== null && right !== null })),
  }
}

export function chooseAll({ title, body, tasks }: Comparison, side: 'left' | 'right'): Choices {
  return Object.fromEntries([title, ...body, ...tasks].filter(row => !row.same).map(row =>
    [row.key, { left: side === 'left' && row.left !== null, right: side === 'right' && row.right !== null }]))
}

function picked<T>(rows: Row<T>[], choices: Choices): T[] {
  return rows.flatMap(row => {
    if (row.same) return row.left === null ? [] : [row.left]
    const choice = choices[row.key]
    return [choice?.left ? row.left : null, choice?.right ? row.right : null].filter((item): item is T & {} => item !== null)
  })
}

export function mergeChoices({ title, body, tasks }: Comparison, choices: Choices): MergedText {
  const kept = new Map<string, Task>()
  for (const task of picked(tasks, choices)) {
    // A moved item can be picked on both sides. Keep one unless the text or state differs.
    let id = task.id
    while (kept.has(id) && !sameTask(kept.get(id) ?? null, task)) id += '-2'
    if (!kept.has(id)) kept.set(id, id === task.id ? task : { ...task, id })
  }
  return { title: picked([title], choices)[0] ?? title.left ?? '', body: picked(body, choices).join('\n'), tasks: [...kept.values()] }
}

/** The library after saving a merge, or the same library when either note is no longer what was compared. */
export function applyMerge(library: Library, original: Note, copy: Note, merged: MergedText, now: number): Library {
  const find = (id: string) => library.notes.find(note => note.id === id)
  if (!sameNote(find(original.id), original) || !sameNote(find(copy.id), copy)) return library
  if (original.deletedAt !== null || copy.deletedAt !== null) return library
  return {
    ...library,
    notes: library.notes.map(note => {
      const updatedAt = Math.max(now, note.updatedAt + 1)
      if (note.id === copy.id) return { ...note, deletedAt: now, updatedAt }
      if (note.id !== original.id || sameNote({ ...note, ...merged }, note)) return note
      return { ...note, ...merged, updatedAt }
    }),
  }
}

export function mergeSaved(library: Library, original: Note, copy: Note, merged: MergedText): boolean {
  const trashed = library.notes.find(note => note.id === copy.id)
  return trashed?.deletedAt != null && sameNote(library.notes.find(note => note.id === original.id), { ...original, ...merged })
}
