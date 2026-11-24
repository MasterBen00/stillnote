import { noteMarkdown, type Note } from './model'

export type NoteFormat = 'pdf' | 'markdown' | 'text'

export function downloadFile(name: string, data: string, type: string) {
  const url = URL.createObjectURL(new Blob([data], { type }))
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = name
  anchor.click()
  window.setTimeout(() => URL.revokeObjectURL(url), 1000)
}

function title(note: Note) {
  return note.title.trim() || 'Untitled note'
}

function noteText(note: Note): string {
  const tasks = note.tasks.map(task => (task.checked ? '[x] ' : '[ ] ') + task.text)
  return [title(note), note.body.trim(), tasks.join('\n')].filter(Boolean).join('\n\n') + '\n'
}

export function exportNotes(notes: Note[], format: Exclude<NoteFormat, 'pdf'>, single: boolean) {
  const markdown = format === 'markdown'
  const base = single && notes[0]
    ? title(notes[0]).replace(/[\\/:*?"<>|\x00-\x1F]/g, '-').slice(0, 100)
    : 'stillnote-notes'
  downloadFile(base + (markdown ? '.md' : '.txt'), notes.map(markdown ? noteMarkdown : noteText).join('\n---\n\n'),
    markdown ? 'text/markdown;charset=utf-8' : 'text/plain;charset=utf-8')
}
