<script setup lang="ts">
import type { Folder, Note } from './model'
defineProps<{ notes: Note[]; folders: Folder[] }>()
const date = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' })
</script>

<template>
  <section class="print-notes" aria-hidden="true">
    <article v-for="note in notes" :key="note.id">
      <header>
        <h1>{{ note.title.trim() || 'Untitled note' }}</h1>
        <p>{{ date.format(note.updatedAt) }}<template v-if="note.folderId"> · {{ folders.find(folder => folder.id === note.folderId)?.name }}</template></p>
      </header>
      <div class="print-note-body">{{ note.body }}</div>
      <ul v-if="note.tasks.length">
        <li v-for="task in note.tasks" :key="task.id">
          <span class="print-check">{{ task.checked ? '✓' : '' }}</span><span>{{ task.text }}</span>
        </li>
      </ul>
    </article>
  </section>
</template>

<style>
.print-notes { display: none; }
@media print {
  @page { margin: 17mm 18mm; }
  html, body { margin: 0 !important; background: white !important; color: black !important; }
  #app > :not(.stillnote-app), .stillnote-app > :not(.workspace-wrapper), .workspace-wrapper > :not(.print-notes) { display: none !important; }
  .workspace-wrapper { display: block !important; height: auto !important; overflow: visible !important; }
  .print-notes { display: block; font: 11pt/1.55 system-ui, sans-serif; }
  .print-notes article + article { break-before: page; }
  .print-notes header { break-after: avoid; margin: 0 0 22px; border-bottom: 1px solid #ccc; padding-bottom: 11px; }
  .print-notes h1 { font: 600 26pt/1.25 Georgia, serif; margin: 0; overflow-wrap: anywhere; }
  .print-notes header p { margin: 5px 0 0; font-size: 9.5pt; color: #555; }
  .print-note-body { white-space: pre-wrap; overflow-wrap: anywhere; }
  .print-notes ul { padding: 0; }
  .print-notes li { break-inside: avoid; list-style: none; display: grid; grid-template-columns: 16px 1fr; gap: 8px; margin: 5px 0; overflow-wrap: anywhere; }
  .print-check { display: inline-grid; place-items: center; font-size: 9pt; line-height: 1; width: 14px; height: 14px; margin-top: 3px; border: 1px solid #666; border-radius: 2px; }
}
</style>
