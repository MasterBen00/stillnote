import { computed, onBeforeUnmount, ref, shallowRef } from 'vue'
import { emptyLibrary } from './model'
import { changeLibrary, type LibraryChange } from './storage'

export function useLibrary() {
  const saved = shallowRef(emptyLibrary())
  const pending = shallowRef<LibraryChange[]>([])
  const ready = ref(false)
  const failed = ref(false)
  const library = computed(() => pending.value.reduce((state, change) => change(state), saved.value))
  const channel = typeof BroadcastChannel === 'undefined' ? undefined : new BroadcastChannel('stillnote')
  let saving = false
  let refreshNeeded = false

  async function refresh() {
    if (saving) {
      refreshNeeded = true
      return
    }
    try {
      saved.value = await changeLibrary()
      ready.value = true
      if (!pending.value.length) failed.value = false
    } catch {
      failed.value = true
    }
  }

  async function flush() {
    if (saving) return
    if (!ready.value) {
      await refresh()
      if (!ready.value) return
    }
    saving = true
    failed.value = false
    try {
      for (let change = pending.value[0]; change; change = pending.value[0]) {
        saved.value = await changeLibrary(change)
        pending.value = pending.value.slice(1)
        channel?.postMessage('saved')
      }
    } catch {
      failed.value = true
    } finally {
      saving = false
      if (refreshNeeded) {
        refreshNeeded = false
        void refresh()
      }
    }
  }

  function update(change: LibraryChange) {
    pending.value = [...pending.value, change]
    void flush()
  }

  if (channel) channel.onmessage = () => { void refresh() }
  onBeforeUnmount(() => channel?.close())

  return { library, ready, failed, pending, refresh, flush, update }
}
