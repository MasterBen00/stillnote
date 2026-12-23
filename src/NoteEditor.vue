<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, ref } from 'vue'
import { ArrowLeft, Check, ChevronDown, ClipboardList, Ellipsis, FileDown, FileText, FileType, Folder as FolderIcon, Pin, Plus, RotateCcw, Trash2, X } from 'lucide-vue-next'
import type { Folder, Note, Task } from './model'

type ExportFormat = 'pdf' | 'markdown' | 'text'
const props = defineProps<{ note: Note; folders: Folder[] }>()
const emit = defineEmits<{
  change: [patch: Partial<Pick<Note, 'title' | 'body' | 'tasks' | 'folderId' | 'pinned'>>]
  back: []
  trash: []
  restore: []
  template: []
  compare: []
  export: [format: ExportFormat]
}>()
const titleInput = ref<HTMLInputElement>()
const bodyInput = ref<HTMLTextAreaElement>()
const taskList = ref<HTMLElement>()
const noteMenu = ref<HTMLDetailsElement>()
const folderMenu = ref<HTMLDetailsElement>()
const exportMenu = ref<HTMLDetailsElement>()
const editing = computed(() => props.note.deletedAt === null)
const date = new Intl.DateTimeFormat(undefined, { dateStyle: 'long' })
const folderLabel = computed(() => props.folders.find(folder => folder.id === props.note.folderId)?.name ?? 'No folder')

function addTask() {
  const id = crypto.randomUUID()
  emit('change', { tasks: [...props.note.tasks, { id, text: '', checked: false }] })
  void nextTick(() => taskList.value?.querySelector<HTMLInputElement>('input[data-task="' + id + '"]')?.focus())
}

function changeTask(id: string, patch: Partial<Task>) {
  emit('change', { tasks: props.note.tasks.map(task => task.id === id ? { ...task, ...patch } : task) })
}

function move(folderId: string | null) {
  emit('change', { folderId })
  closeMenu(folderMenu.value)
}

function dismissMenus(event: PointerEvent) {
  for (const menu of [noteMenu.value, folderMenu.value, exportMenu.value]) {
    if (menu?.open && event.target instanceof Node && !menu.contains(event.target)) menu.open = false
  }
}

function closeMenu(menu?: HTMLDetailsElement) {
  if (!menu?.open) return
  menu.open = false
  menu.querySelector('summary')?.focus()
}

function exportNote(format: ExportFormat) {
  closeMenu(exportMenu.value)
  emit('export', format)
}

function trashNote() {
  closeMenu(noteMenu.value)
  emit('trash')
}

function useTemplate() {
  closeMenu(noteMenu.value)
  emit('template')
}

onMounted(() => document.addEventListener('pointerdown', dismissMenus))
onUnmounted(() => document.removeEventListener('pointerdown', dismissMenus))
defineExpose({ focusTitle: () => titleInput.value?.focus() })
</script>

<template>
  <section class="editor" aria-label="Note editor">
    <div class="editor-toolbar">
      <button class="icon-button mobile-only" aria-label="Back to notes" @click="emit('back')"><ArrowLeft /></button>
      <div class="toolbar-spacer"></div>
      <button v-if="editing" class="icon-button framed" :class="{ 'is-pinned': note.pinned }"
        :aria-label="note.pinned ? 'Unpin note' : 'Pin note'" :title="note.pinned ? 'Unpin note' : 'Pin note'"
        :aria-pressed="note.pinned" @click="emit('change', { pinned: !note.pinned })"><Pin /></button>
      <button v-else class="secondary-button" @click="emit('restore')"><RotateCcw /> Restore note</button>
      <details ref="exportMenu" class="dropdown" @keydown.esc.stop.prevent="closeMenu(exportMenu)">
        <summary class="editor-export-action" aria-label="Export note" title="Export note"><FileDown /> <span>Export</span></summary>
        <div class="dropdown-panel">
          <button @click="exportNote('pdf')"><FileType /> Export PDF</button>
          <button @click="exportNote('markdown')"><FileText /> Export Markdown</button>
          <button @click="exportNote('text')"><FileText /> Export plain text</button>
        </div>
      </details>
      <details v-if="editing" ref="noteMenu" class="dropdown" @keydown.esc.stop.prevent="closeMenu(noteMenu)">
        <summary class="icon-button framed" aria-label="Note actions" title="Note actions"><Ellipsis /></summary>
        <div class="dropdown-panel">
          <button v-if="note.tasks.length" @click="useTemplate"><ClipboardList /> Use as template</button>
          <button class="danger-text" @click="trashNote"><Trash2 /> Move to trash</button>
        </div>
      </details>
    </div>

    <article class="writing">
      <input ref="titleInput" class="note-title" :value="note.title" placeholder="Untitled note"
        aria-label="Note title" :readonly="!editing" @keydown.enter.prevent="bodyInput?.focus()"
        @input="emit('change', { title: ($event.target as HTMLInputElement).value })" />
      <div class="metadata">
        <time :datetime="new Date(note.updatedAt).toISOString()">{{ date.format(note.updatedAt) }}</time>
        <details v-if="editing" ref="folderMenu" class="dropdown folder-picker" @keydown.esc.stop.prevent="closeMenu(folderMenu)">
          <summary :aria-label="'Move note to folder, currently ' + folderLabel"><FolderIcon />{{ folderLabel }}<ChevronDown /></summary>
          <div class="dropdown-panel">
            <button @click="move(null)">No folder <Check v-if="note.folderId === null" /></button>
            <button v-for="folder in folders" :key="folder.id" @click="move(folder.id)">
              {{ folder.name }} <Check v-if="note.folderId === folder.id" />
            </button>
          </div>
        </details>
      </div>
      <div v-if="editing && note.conflictOf" class="conflict-banner">
        <span>This copy was saved because the note changed on two devices.</span>
        <button class="secondary-button" @click="emit('compare')">Compare with original</button>
      </div>
      <div class="body-field" :data-text="note.body">
        <textarea ref="bodyInput" aria-label="Note body" placeholder="Start writing…" :value="note.body"
          :readonly="!editing" rows="2" @input="emit('change', { body: ($event.target as HTMLTextAreaElement).value })"></textarea>
      </div>

      <ul v-if="note.tasks.length" ref="taskList" class="tasks" aria-label="Checklist">
        <li v-for="(task, index) in note.tasks" :key="task.id" :class="{ checked: task.checked }">
          <input type="checkbox" :checked="task.checked" :disabled="!editing" :aria-label="'Complete checklist item ' + (index + 1)"
            @change="changeTask(task.id, { checked: ($event.target as HTMLInputElement).checked })" />
          <input :data-task="task.id" :value="task.text" placeholder="Checklist item" :readonly="!editing"
            :aria-label="'Checklist item ' + (index + 1)" @keydown.enter.prevent="editing && addTask()"
            @input="changeTask(task.id, { text: ($event.target as HTMLInputElement).value })" />
          <button v-if="editing" class="icon-button remove-task" :aria-label="'Remove checklist item ' + (index + 1)"
            @click="emit('change', { tasks: note.tasks.filter(item => item.id !== task.id) })"><X /></button>
        </li>
      </ul>
      <button v-if="editing" class="add-task" @click="addTask">
        <Plus v-if="note.tasks.length" /><ClipboardList v-else />{{ note.tasks.length ? 'Add item' : 'Add checklist item' }}
      </button>
    </article>
  </section>
</template>
