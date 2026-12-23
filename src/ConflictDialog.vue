<script setup lang="ts">
import { computed, nextTick, ref, shallowRef } from 'vue'
import { X } from 'lucide-vue-next'
import { chooseAll, compareNotes, mergeChoices, type Choices, type MergedText, type Row } from './conflict'
import type { Note, Task } from './model'
import { sameNote } from './reconcile'

const props = defineProps<{ notes: Note[]; save: (original: Note, copy: Note, merged: MergedText) => Promise<boolean> }>()
const dialog = ref<HTMLDialogElement>()
const heading = ref<HTMLHeadingElement>()
const copyId = ref('')
const original = shallowRef<Note>()
const copy = shallowRef<Note>()
const choices = ref<Choices>({})
const saving = ref(false)
const error = ref('')

const comparison = computed(() => original.value && copy.value && original.value.deletedAt === null && copy.value.deletedAt === null
  ? compareNotes(original.value, copy.value) : null)
const merged = computed(() => comparison.value && mergeChoices(comparison.value, choices.value))
const changes = computed(() => Object.keys(choices.value).length)
const stale = computed(() => !saving.value && [original.value, copy.value].some(note =>
  note && !sameNote(note, props.notes.find(item => item.id === note.id))))
const sections = computed(() => comparison.value ? [
  { label: 'Title', unit: 'line', groups: group([comparison.value.title]) },
  { label: 'Text', unit: 'line', groups: group(comparison.value.body) },
  { label: 'Checklist', unit: 'item', groups: group(comparison.value.tasks) },
].filter(section => section.groups.length) : [])

type AnyRow = Row<string> | Row<Task>
/** Long unchanged runs are folded so the choices stay easy to find. */
function group(rows: AnyRow[]) {
  const groups: { fold: boolean; rows: AnyRow[] }[] = []
  for (const row of rows) {
    const last = groups.at(-1)
    if (last && last.rows[0]?.same === row.same) last.rows.push(row)
    else groups.push({ fold: false, rows: [row] })
  }
  return groups.map(item => ({ ...item, fold: Boolean(item.rows[0]?.same) && item.rows.length > 3 }))
}

function load() {
  copy.value = props.notes.find(note => note.id === copyId.value)
  original.value = props.notes.find(note => note.id === copy.value?.conflictOf)
  choices.value = comparison.value ? chooseAll(comparison.value, 'left') : {}
  error.value = ''
}

async function show(id: string) {
  copyId.value = id
  load()
  await nextTick()
  dialog.value?.showModal()
}

function reload() {
  load()
  void nextTick(() => heading.value?.focus())
}

function choose(row: AnyRow, side: 'left' | 'right', checked: boolean) {
  const current = choices.value[row.key]
  if (!current) return
  choices.value[row.key] = row.single ? { left: side === 'left', right: side === 'right' } : { ...current, [side]: checked }
}

function useAll(side: 'left' | 'right') {
  if (comparison.value) choices.value = chooseAll(comparison.value, side)
}

async function submit() {
  if (!original.value || !copy.value || !merged.value || saving.value || stale.value) return
  saving.value = true
  error.value = ''
  try {
    if (await props.save(original.value, copy.value, merged.value)) dialog.value?.close()
    else error.value = 'One of these notes changed before the merge was saved. Nothing was changed. Reload the comparison to continue.'
  } finally {
    saving.value = false
  }
}

const sides = [['left', 'Original'], ['right', 'Conflict copy']] as const
function text(value: string | Task) { return typeof value === 'string' ? value : value.text }
defineExpose({ show })
</script>

<template>
  <dialog ref="dialog" class="dialog conflict-dialog" aria-labelledby="conflict-title" @cancel="saving && $event.preventDefault()">
    <div class="dialog-inner">
      <button class="icon-button dialog-close" aria-label="Close" :disabled="saving" @click="dialog?.close()"><X /></button>
      <h2 id="conflict-title" ref="heading" tabindex="-1">Compare with original</h2>
      <p v-if="!copy || copy.deletedAt !== null">This conflict copy is no longer in your active notes. If it is in Trash, restore it to compare.</p>
      <p v-else-if="!original">The original note is no longer in your library. This copy is a complete note, so you can keep using it.</p>
      <p v-else-if="original.deletedAt !== null">The original note is in Trash. Restore it to compare the two, or keep using this copy.</p>
      <template v-else-if="merged">
        <p>Pick what to keep. Your notes stay as they are until you save.</p>
        <div v-if="changes" class="conflict-bulk">
          <button class="secondary-button" @click="useAll('left')">Use all from original</button>
          <button class="secondary-button" @click="useAll('right')">Use all from copy</button>
        </div>
        <p v-else>The title, text and checklist are the same in both notes.</p>

        <section v-for="section in sections" :key="section.label" class="conflict-section" :aria-label="section.label">
          <h3>{{ section.label }}</h3>
          <template v-for="(part, index) in section.groups" :key="index">
            <component :is="part.fold ? 'details' : 'div'" v-if="part.rows[0]?.same" class="conflict-same">
              <summary v-if="part.fold">{{ part.rows.length }} unchanged {{ section.unit }}s</summary>
              <p v-for="row in part.rows" :key="row.key">{{ text(row.left ?? '') || (section.label === 'Title' ? 'Untitled note' : ' ') }} <span v-if="row.left && typeof row.left !== 'string'" class="conflict-state">{{ row.left.checked ? 'Done' : 'Not done' }}</span></p>
            </component>
            <template v-else>
              <div v-for="row in part.rows" :key="row.key" class="conflict-row" role="group" :aria-label="'Changed ' + section.unit">
                <template v-for="[side, label] in sides" :key="side">
                  <label v-if="row[side] !== null" class="conflict-cell" :class="{ chosen: choices[row.key]?.[side] }">
                    <input :type="row.single ? 'radio' : 'checkbox'" :name="'conflict-' + row.key" :checked="choices[row.key]?.[side]"
                      :disabled="saving" @change="choose(row, side, ($event.target as HTMLInputElement).checked)" />
                    <span class="conflict-value">
                      <span class="conflict-side">{{ label }}</span>
                      <span v-if="text(row[side]!)">{{ text(row[side]!) }}</span>
                      <em v-else>{{ section.label === 'Title' ? 'Untitled note' : 'Blank ' + section.unit }}</em>
                      {{ ' ' }}<span v-if="typeof row[side] !== 'string'" class="conflict-state">{{ (row[side] as Task).checked ? 'Done' : 'Not done' }}</span>
                    </span>
                  </label>
                  <div v-else class="conflict-cell absent"><span class="conflict-value"><span class="conflict-side">{{ label }}</span><em>Not in this version</em></span></div>
                </template>
              </div>
            </template>
          </template>
        </section>

        <section class="conflict-section" aria-labelledby="conflict-preview">
          <h3 id="conflict-preview">Merged result</h3>
          <div class="conflict-preview">
            <strong>{{ merged.title.trim() || 'Untitled note' }}</strong>
            <div v-if="merged.body" class="conflict-body">{{ merged.body }}</div>
            <ul v-if="merged.tasks.length">
              <li v-for="task in merged.tasks" :key="task.id">{{ task.text || 'Blank item' }} <span class="conflict-state">{{ task.checked ? 'Done' : 'Not done' }}</span></li>
            </ul>
            <em v-if="!merged.body && !merged.tasks.length">No text or checklist</em>
          </div>
        </section>
      </template>

      <div class="conflict-footer">
        <p v-if="stale" role="alert">One of these notes changed while this was open. Reload to compare the latest versions. Your picks will be reset.</p>
        <p v-else-if="error" class="danger-text" role="alert">{{ error }}</p>
        <p v-else-if="merged">Saving updates the original and moves this copy to Trash. The original keeps its folder and pin.</p>
        <button v-if="stale || error" class="secondary-button" @click="reload">Reload comparison</button>
        <button v-if="merged" class="primary-button" :disabled="saving || stale" @click="submit">{{ saving ? 'Saving…' : 'Save merged note' }}</button>
        <button class="secondary-button" :disabled="saving" @click="dialog?.close()">{{ merged ? 'Cancel' : 'Close' }}</button>
      </div>
    </div>
  </dialog>
</template>
