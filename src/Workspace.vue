<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue'
import { Archive, ArrowDownToLine, ArrowUpFromLine, BookOpen, ChevronLeft, FileDown, FolderClosed, LogIn, LogOut, Menu, NotebookText, Pin, Plus, Search, Trash2, X } from 'lucide-vue-next'
import { useRegisterSW } from 'virtual:pwa-register/vue'
import ConflictDialog from './ConflictDialog.vue'
import NoteEditor from './NoteEditor.vue'
import ThemeToggle from './ThemeToggle.vue'
import PrintNotes from './PrintNotes.vue'
import type { User } from './api'
import { applyMerge, mergeSaved, type MergedText } from './conflict'
import { downloadFile, exportNotes, type NoteFormat } from './export'
import { emptyLibrary, exportBackup, makeChecklistFromTemplate, makeNote, mergeBackup, readBackup, searchNotes, type Library, type Note } from './model'
import { reconcileLibraries } from './reconcile'
import { readImportableNotes } from './storage'
import { useLibrary } from './useLibrary'
import { useSync } from './useSync'
import './workspace-additions.css'

const props = defineProps<{ account: User | null; signingOut: boolean; accountError: string }>()
const emit = defineEmits<{ signin: []; signout: [] }>()
const { library, ready, failed, pending, refresh, flush, update, receivedSync } = useLibrary(props.account?.id, () => sync.schedule())
const sync = useSync(props.account?.id, receivedSync)
const syncStatus = sync.status
const { offlineReady, needRefresh, updateServiceWorker } = useRegisterSW()
const filter = ref('all')
const query = ref('')
const order = ref<'recent' | 'oldest' | 'title'>('recent')
const selectedId = ref<string | null>(null)
const mobileEditor = ref(false)
const showSidebar = ref(false)
const searchInput = ref<HTMLInputElement>()
const editor = ref<InstanceType<typeof NoteEditor>>()
const dialog = ref<HTMLDialogElement>()
const conflictDialog = ref<InstanceType<typeof ConflictDialog>>()
const fileInput = ref<HTMLInputElement>()
const dialogMode = ref<'backup' | 'folder' | 'export' | 'local-import'>('backup')
const folderName = ref('')
const backup = shallowRef<Library | null>(null)
const localImport = shallowRef<Library | null>(null)
const importError = ref('')
const printSelection = shallowRef<Note[] | null>(null)
const backupError = ref('')
const toast = ref('')
const date = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric', year: 'numeric' })
const titleOrder = new Intl.Collator(undefined, { sensitivity: 'base', numeric: true })
let toastTimer: ReturnType<typeof setTimeout> | undefined

const visible = computed(() => {
  const folders = library.value.folders
  const searching = query.value.trim().length > 0
  const source = searching && filter.value !== 'trash' ? library.value.notes : library.value.notes.filter(note => {
    if (filter.value === 'pinned') return note.pinned
    if (folders.some(folder => folder.id === filter.value)) return note.folderId === filter.value
    return true
  })
  const notes = searchNotes(source, query.value, filter.value === 'trash')
  if (order.value === 'title') return notes.sort((a, b) => titleOrder.compare(title(a), title(b)))
  if (order.value === 'oldest') return notes.sort((a, b) => a.updatedAt - b.updatedAt)
  return notes
})
const pinned = computed(() => filter.value === 'trash' ? [] : visible.value.filter(note => note.pinned))
const others = computed(() => filter.value === 'trash' ? visible.value : visible.value.filter(note => !note.pinned))
const groups = computed(() => [{ label: 'Pinned', notes: pinned.value }, { label: filter.value === 'trash' ? 'Trash' : 'Notes', notes: others.value }].filter(group => group.notes.length))
const heading = computed(() => {
  if (query.value.trim() && filter.value !== 'trash') return 'Search results'
  if (filter.value === 'pinned') return 'Pinned'
  if (filter.value === 'trash') return 'Trash'
  return library.value.folders.find(folder => folder.id === filter.value)?.name ?? 'All notes'
})
const selected = computed(() => visible.value.find(note => note.id === selectedId.value) ?? null)
const exportable = computed(() => searchNotes(library.value.notes, ''))
const syncLabels = {
  idle: 'On this device', pending: 'Waiting to sync', syncing: 'Syncing…', synced: 'Synced', offline: 'Offline · changes saved here',
  reauth: 'Sign in to resume sync', 'too-large': 'Large note saved on this device', error: 'Sync paused · changes saved here',
}

watch(visible, notes => {
  if (!notes.some(note => note.id === selectedId.value)) selectedId.value = notes[0]?.id ?? null
}, { immediate: true })

function notify(message: string) {
  toast.value = message
  clearTimeout(toastTimer)
  toastTimer = setTimeout(() => { toast.value = '' }, 3800)
}

function chooseFilter(id: string) {
  query.value = ''
  filter.value = id
  showSidebar.value = false
  mobileEditor.value = false
}

function createNote() {
  if (!ready.value) return
  const folderId = library.value.folders.some(folder => folder.id === filter.value) ? filter.value : null
  openNewNote(makeNote(folderId))
}

function useTemplate(note: Note) {
  if (!ready.value || note.deletedAt !== null || !note.tasks.length) return
  openNewNote(makeChecklistFromTemplate(note))
  notify('New checklist created from template')
}

function openNewNote(note: Note) {
  filter.value = note.folderId ?? 'all'
  query.value = ''
  update(state => ({ ...state, notes: [...state.notes, note] }))
  selectedId.value = note.id
  showSidebar.value = false
  mobileEditor.value = true
  void nextTick(() => editor.value?.focusTitle())
}

function patchNote(id: string, patch: Partial<Note>) {
  const updatedAt = Date.now()
  update(state => ({
    ...state,
    notes: state.notes.map(note => note.id === id ? { ...note, ...patch, updatedAt: Math.max(updatedAt, note.updatedAt + 1) } : note),
  }))
}

function trashNote(id: string) {
  patchNote(id, { deletedAt: Date.now() })
  mobileEditor.value = false
  notify('Moved to trash')
}

function restoreNote(id: string) {
  patchNote(id, { deletedAt: null })
  chooseFilter('all')
  selectedId.value = id
  notify('Note restored')
}

async function saveMerge(original: Note, copy: Note, merged: MergedText) {
  const now = Date.now()
  update(state => applyMerge(state, original, copy, merged, now))
  await flush()
  if (!mergeSaved(library.value, original, copy, merged)) return false
  chooseFilter('all')
  selectedId.value = original.id
  mobileEditor.value = true
  if (!failed.value) notify('Merged note saved. The conflict copy is in Trash.')
  return true
}

function title(note: Note) { return note.title.trim() || 'Untitled note' }
function preview(note: Note) { return note.body.trim() || note.tasks.find(task => task.text.trim())?.text || 'Empty note' }

async function exportDocument(format: NoteFormat, notes: Note[], single = false) {
  if (!notes.length) return
  dialog.value?.close()
  if (format !== 'pdf') {
    exportNotes(notes, format, single)
    return
  }
  printSelection.value = [...notes]
  await nextTick()
  window.print()
}

function exportLibrary() {
  downloadFile('stillnote-' + new Date().toISOString().slice(0, 10) + '.json', exportBackup(library.value), 'application/json')
  notify('Backup downloaded')
}

async function openDialog(mode: typeof dialogMode.value) {
  if (!ready.value) return
  dialogMode.value = mode
  backup.value = null
  backupError.value = ''
  folderName.value = ''
  await nextTick()
  dialog.value?.showModal()
}

async function previewLocalImport() {
  localImport.value = null
  importError.value = ''
  await openDialog('local-import')
  try {
    localImport.value = await readImportableNotes()
  } catch {
    importError.value = 'Could not read notes on this device.'
  }
}

function importLocalNotes() {
  const incoming = localImport.value
  if (!props.account || !incoming) return
  const ids = new Map<string, string>()
  update(state => reconcileLibraries(emptyLibrary(), incoming, state, noteId => {
    const existing = ids.get(noteId)
    if (existing) return existing
    const id = crypto.randomUUID()
    ids.set(noteId, id)
    return id
  }))
  chooseFilter('all')
  dialog.value?.close()
  notify('Local notes added to your library')
}

async function requestSignout() {
  await flush()
  if (!failed.value) emit('signout')
}

function resetPrintSelection() { printSelection.value = null }

function createFolder() {
  const name = folderName.value.trim()
  if (!name) return
  const folder = { id: crypto.randomUUID(), name }
  update(state => ({ ...state, folders: [...state.folders, folder] }))
  chooseFilter(folder.id)
  dialog.value?.close()
}

async function selectBackup(event: Event) {
  const input = event.target as HTMLInputElement
  const file = input.files?.[0]
  input.value = ''
  if (!file) return
  backup.value = null
  backupError.value = ''
  try {
    backup.value = readBackup(await file.text())
  } catch (error) {
    backupError.value = error instanceof SyntaxError ? 'Choose a valid Stillnote JSON backup.' : error instanceof Error ? error.message : 'Could not read this file.'
  }
}

function restoreBackup() {
  const incoming = backup.value
  if (!incoming) return
  update(state => mergeBackup(state, incoming))
  chooseFilter('all')
  dialog.value?.close()
  notify('Backup imported')
}

function shortcuts(event: KeyboardEvent) {
  if (!(event.ctrlKey || event.metaKey) || event.altKey || document.querySelector('dialog[open]')) return
  if (event.key.toLowerCase() === 'k') {
    event.preventDefault()
    mobileEditor.value = false
    showSidebar.value = false
    void nextTick(() => searchInput.value?.focus())
  }
  if (event.key.toLowerCase() === 'n' && event.shiftKey) {
    event.preventDefault()
    createNote()
  }
}

function protectPending(event: BeforeUnloadEvent) {
  if (pending.value.length) event.preventDefault()
}

onMounted(() => {
  void refresh()
  window.addEventListener('keydown', shortcuts)
  window.addEventListener('beforeunload', protectPending)
  window.addEventListener('afterprint', resetPrintSelection)
})
onBeforeUnmount(() => {
  window.removeEventListener('keydown', shortcuts)
  window.removeEventListener('beforeunload', protectPending)
  window.removeEventListener('afterprint', resetPrintSelection)
  clearTimeout(toastTimer)
})
</script>

<template>
  <div class="workspace-wrapper">
  <main class="shell" :class="{ 'show-editor': mobileEditor, 'show-sidebar': showSidebar }">
    <button v-if="showSidebar" class="mobile-scrim" aria-label="Close navigation" @click="showSidebar = false"></button>
    <aside class="sidebar" aria-label="Navigation">
      <div class="brand"><img src="/icon.svg" alt="" /> <span>Stillnote<span class="brand-accent" aria-hidden="true">.</span></span><button class="icon-button mobile-only" aria-label="Close navigation" @click="showSidebar = false"><ChevronLeft /></button></div>
      <button class="primary-button new-note" :disabled="!ready" @click="createNote"><Plus /> New note</button>
      <nav class="navigation" aria-label="Notes and folders">
        <button :class="{ active: filter === 'all' }" @click="chooseFilter('all')"><NotebookText /> All notes</button>
        <button :class="{ active: filter === 'pinned' }" @click="chooseFilter('pinned')"><Pin /> Pinned</button>
        <div class="folder-header"><span>Folders</span><button class="icon-button" aria-label="New folder" :disabled="!ready" @click="openDialog('folder')"><Plus /></button></div>
        <button v-for="folder in library.folders" :key="folder.id" :class="{ active: filter === folder.id }" @click="chooseFilter(folder.id)">
          <FolderClosed /><span>{{ folder.name }}</span>
        </button>
      </nav>
      <div class="sidebar-bottom">
        <button :class="{ active: filter === 'trash' }" @click="chooseFilter('trash')"><Trash2 /> <span>Trash</span></button>
        <button :disabled="!ready" @click="openDialog('backup')"><Archive /> <span>Backup &amp; restore</span></button>
        <button :disabled="!ready" @click="openDialog('export')"><FileDown /> <span>Export all notes</span></button>
        <button v-if="account" :disabled="!ready" @click="previewLocalImport"><ArrowUpFromLine /> <span>Import local notes</span></button>
        <ThemeToggle />
        <div v-if="account" class="account-strip">
          <div class="account-avatar" aria-hidden="true">{{ account.username.slice(0, 1).toUpperCase() }}</div>
          <div>
            <span class="account-name">{{ account.username }}</span>
            <span class="sync-status" role="status" :data-sync-status="syncStatus">{{ syncLabels[syncStatus] }}</span>
          </div>
          <div class="account-actions">
            <button v-if="syncStatus === 'reauth'" class="icon-button" title="Sign in to resume sync" aria-label="Sign in to resume sync" @click="emit('signin')"><LogIn /></button>
            <button class="icon-button" title="Sign out" aria-label="Sign out" :disabled="signingOut" @click="requestSignout"><LogOut /></button>
          </div>
        </div>
        <button v-else class="workspace-actions" @click="emit('signin')"><LogIn /> <span>Sign in to sync</span></button>
        <p v-if="accountError" class="workspace-error" role="alert">{{ accountError }}</p>
      </div>
    </aside>

    <section class="list-pane" aria-label="Notes list">
      <header class="list-header">
        <div class="list-heading">
          <button class="icon-button mobile-only" aria-label="Open navigation" @click="showSidebar = true"><Menu /></button>
          <h1>{{ heading }}</h1>
          <span v-if="ready" class="note-count">{{ visible.length }} {{ visible.length === 1 ? 'note' : 'notes' }}</span>
          <button class="icon-button mobile-only mobile-create" aria-label="New note" :disabled="!ready" @click="createNote"><Plus /></button>
        </div>
        <label class="search-field">
          <Search />
          <input ref="searchInput" v-model="query" type="text" aria-label="Search notes" placeholder="Search notes…" />
          <button v-if="query" class="icon-button" aria-label="Clear search" @click.prevent="query = ''; searchInput?.focus()"><X /></button>
        </label>
        <label class="note-order">
          Sort by
          <select v-model="order" :disabled="!ready">
            <option value="recent">Recently updated</option>
            <option value="oldest">Least recently updated</option>
            <option value="title">Title A–Z</option>
          </select>
        </label>
      </header>
      <div class="note-stack">
        <p v-if="!ready && !failed" class="empty-list">Opening your notes…</p>
        <p v-else-if="ready && !visible.length" class="empty-list">{{ query.trim() ? 'No matching notes.' : filter === 'trash' ? 'Trash is empty.' : 'No notes here yet.' }}</p>
        <section v-for="group in groups" :key="group.label" class="note-group" :aria-label="group.label">
          <h2>{{ group.label }}</h2>
          <button v-for="note in group.notes" :key="note.id" class="note-card" :class="{ selected: note.id === selectedId }"
            :aria-current="note.id === selectedId ? 'true' : undefined" @click="selectedId = note.id; mobileEditor = true">
            <span class="card-title">{{ title(note) }} <Pin v-if="note.pinned && note.deletedAt === null" /></span>
            <span class="card-preview">{{ preview(note) }}</span>
            <time :datetime="new Date(note.updatedAt).toISOString()">{{ date.format(note.updatedAt) }}</time>
          </button>
        </section>
      </div>
    </section>

    <NoteEditor v-if="selected" :key="selected.id" ref="editor" :note="selected" :folders="library.folders"
      @back="mobileEditor = false" @change="patch => selected && patchNote(selected.id, patch)"
      @trash="trashNote(selected.id)" @restore="restoreNote(selected.id)"
      @template="useTemplate(selected)" @compare="conflictDialog?.show(selected.id)"
      @export="format => selected && exportDocument(format ?? 'markdown', [selected], true)" />
    <section v-else class="editor empty-editor" aria-label="Note editor">
      <button v-if="mobileEditor" class="icon-button mobile-only" aria-label="Back to notes" @click="mobileEditor = false"><ChevronLeft /></button>
      <BookOpen />
      <p>{{ query.trim() ? 'Try a different search.' : 'Choose a note to start writing.' }}</p>
      <button v-if="ready && !query.trim() && filter !== 'trash'" class="secondary-button" @click="createNote"><Plus /> New note</button>
    </section>

    <div v-if="failed" class="notice error" role="alert">
      {{ ready ? 'Changes are waiting to save.' : 'Stillnote could not open browser storage.' }}
      <button @click="flush">Retry</button>
    </div>
    <div v-else-if="toast" class="notice" role="status">{{ toast }}</div>
    <div v-else-if="needRefresh && !pending.length" class="notice" role="status">Update available <button @click="updateServiceWorker(true)">Reload</button></div>
    <div v-else-if="offlineReady" class="notice" role="status">Ready to work offline <button aria-label="Dismiss offline notice" @click="offlineReady = false"><X /></button></div>

    <ConflictDialog ref="conflictDialog" :notes="library.notes" :save="saveMerge" />
    <dialog ref="dialog" class="dialog" aria-labelledby="dialog-title" @click.self="dialog?.close()">
      <div class="dialog-inner">
        <button class="icon-button dialog-close" aria-label="Close" @click="dialog?.close()"><X /></button>
        <template v-if="dialogMode === 'backup'">
          <h2 id="dialog-title">Backup &amp; restore</h2>
          <p>Your notes live in this browser. Save a backup to keep a copy or move them to another device.</p>
          <button class="secondary-button" @click="exportLibrary"><ArrowDownToLine /> Download backup</button>
          <div class="restore-section">
            <h3>Restore a backup</h3>
            <p>Bring back missing notes and folders. When both copies contain a note, the most recently edited copy wins.</p>
            <input ref="fileInput" type="file" accept="application/json,.json" hidden @change="selectBackup" />
            <button class="secondary-button" @click="fileInput?.click()"><ArrowUpFromLine /> Choose backup</button>
            <p v-if="backupError" class="danger-text" role="alert">{{ backupError }}</p>
            <div v-if="backup" class="restore-summary">
              <p>{{ backup.notes.length }} notes and {{ backup.folders.length }} folders</p>
              <button class="primary-button" @click="restoreBackup">Import backup</button>
            </div>
          </div>
        </template>
        <template v-else-if="dialogMode === 'export'">
          <h2 id="dialog-title">Export all notes</h2>
          <p v-if="exportable.length">{{ exportable.length }} {{ exportable.length === 1 ? 'note' : 'notes' }} in this library.</p>
          <p v-else>There are no active notes to export.</p>
          <div class="dialog-actions">
            <button class="primary-button" :disabled="!exportable.length" @click="exportDocument('pdf', exportable)"><FileDown /> Print / Save as PDF</button>
            <button class="secondary-button" :disabled="!exportable.length" @click="exportDocument('markdown', exportable)"><ArrowDownToLine /> Download Markdown</button>
            <button class="secondary-button" :disabled="!exportable.length" @click="exportDocument('text', exportable)"><ArrowDownToLine /> Download plain text</button>
            <button class="secondary-button" @click="exportLibrary"><Archive /> Download JSON backup</button>
          </div>
        </template>
        <template v-else-if="dialogMode === 'local-import'">
          <h2 id="dialog-title">Import local notes</h2>
          <p>Add notes and folders from this browser to your account so they can sync to your other devices.</p>
          <p v-if="importError" class="danger-text" role="alert">{{ importError }}</p>
          <p v-else-if="!localImport">Looking for local notes…</p>
          <p v-else-if="!localImport.notes.length && !localImport.folders.length">There are no personal notes or folders to import from this browser.</p>
          <div v-else class="restore-summary">
            <p>{{ localImport.notes.length }} notes and {{ localImport.folders.length }} folders</p>
            <button class="primary-button" @click="importLocalNotes">Import to my account</button>
          </div>
        </template>
        <form v-else @submit.prevent="createFolder">
          <h2 id="dialog-title">New folder</h2>
          <label for="folder-name">Folder name</label>
          <input id="folder-name" v-model="folderName" maxlength="80" required autofocus />
          <button class="primary-button" type="submit" :disabled="!folderName.trim()">Create folder</button>
        </form>
      </div>
    </dialog>
  </main>
  <PrintNotes :notes="printSelection ?? exportable" :folders="library.folders" />
  </div>
</template>
