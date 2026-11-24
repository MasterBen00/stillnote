<script setup lang="ts">
import { computed, nextTick, ref } from 'vue'
import { ArrowLeft, Check, ChevronDown, ClipboardList, Ellipsis, Pin, Plus, RotateCcw, Trash2, X } from 'lucide-vue-next'
import type { Folder, Note, Task } from './model'

const props = defineProps<{ note: Note; folders: Folder[] }>()
const emit = defineEmits<{
  change: [patch: Partial<Pick<Note, 'title' | 'body' | 'tasks' | 'folderId' | 'pinned'>>]
  back: []
  trash: []
  restore: []
  export: []
}>()
const titleInput = ref<HTMLInputElement>()
const bodyInput = ref<HTMLTextAreaElement>()
const taskList = ref<HTMLElement>()
const noteMenu = ref<HTMLDetailsElement>()
const folderMenu = ref<HTMLDetailsElement>()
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
  if (folderMenu.value) folderMenu.value.open = false
}

function chooseAction(action: 'trash' | 'export') {
  if (noteMenu.value) noteMenu.value.open = false
  if (action === 'trash') emit('trash')
  else emit('export')
}

defineExpose({ focusTitle: () => titleInput.value?.focus() })
</script>

<template>
  <section class="editor" aria-label="Note editor">
    <div class="editor-toolbar">
      <button class="icon-button mobile-only" aria-label="Back to notes" @click="emit('back')"><ArrowLeft /></button>
      <div class="toolbar-spacer"></div>
      <button v-if="editing" class="icon-button framed" :class="{ 'is-pinned': note.pinned }"
        :aria-label="note.pinned ? 'Unpin note' : 'Pin note'" :title="note.pinned ? 'Unpin note' : 'Pin note'"
        @click="emit('change', { pinned: !note.pinned })"><Pin /></button>
      <button v-else class="secondary-button" @click="emit('restore')"><RotateCcw /> Restore note</button>
      <details ref="noteMenu" class="dropdown">
        <summary class="icon-button framed" aria-label="Note actions" title="Note actions"><Ellipsis /></summary>
        <div class="dropdown-panel">
          <button @click="chooseAction('export')">Export Markdown</button>
          <button v-if="editing" class="danger-text" @click="chooseAction('trash')"><Trash2 /> Move to trash</button>
        </div>
      </details>
    </div>

    <article class="writing">
      <input ref="titleInput" class="note-title" :value="note.title" placeholder="Untitled note"
        aria-label="Note title" :readonly="!editing" @keydown.enter.prevent="bodyInput?.focus()"
        @input="emit('change', { title: ($event.target as HTMLInputElement).value })" />
      <div class="metadata">
        <time :datetime="new Date(note.updatedAt).toISOString()">{{ date.format(note.updatedAt) }}</time>
        <details v-if="editing" ref="folderMenu" class="dropdown folder-picker">
          <summary :aria-label="'Move note to folder, currently ' + folderLabel">{{ folderLabel }}<ChevronDown /></summary>
          <div class="dropdown-panel">
            <button @click="move(null)">No folder <Check v-if="note.folderId === null" /></button>
            <button v-for="folder in folders" :key="folder.id" @click="move(folder.id)">
              {{ folder.name }} <Check v-if="note.folderId === folder.id" />
            </button>
          </div>
        </details>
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
