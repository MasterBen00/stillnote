import { computed, onBeforeUnmount, ref, shallowRef } from 'vue'
import { emptyLibrary } from './model'
import { changeLibrary, type LibraryChange } from './storage'

export function useLibrary(accountId?: string, afterSave?: () => void) {
  const saved = shallowRef(emptyLibrary())
  const pending = shallowRef<LibraryChange[]>([])
  const ready = ref(false)
  const failed = ref(false)
  const library = computed(() => pending.value.reduce((state, change) => change(state), saved.value))
  const channel = typeof BroadcastChannel === 'undefined' ? undefined : new BroadcastChannel('stillnote:' + (accountId ?? 'local'))
  let write: Promise<void> | undefined
  let refreshNeeded = false
  let closed = false
  let epoch = 0

  async function refresh() {
    if (write) {
      refreshNeeded = true
      return
    }
    const age = ++epoch
    try {
      const state = await changeLibrary(undefined, accountId)
      if (epoch !== age) return
      saved.value = state
      ready.value = true
      if (!pending.value.length) failed.value = false
    } catch {
      if (epoch === age) failed.value = true
    }
  }

  async function persist() {
    if (!ready.value) {
      // Refresh outside the write lock so startup failures can be retried.
      try {
        saved.value = await changeLibrary(undefined, accountId)
        ready.value = true
      } catch {
        failed.value = true
        return
      }
    }
    failed.value = false
    ++epoch
    try {
      for (let change = pending.value[0]; change; change = pending.value[0]) {
        saved.value = await changeLibrary(change, accountId)
        pending.value = pending.value.slice(1)
        if (!closed) channel?.postMessage('saved')
        afterSave?.()
      }
    } catch {
      failed.value = true
    }
  }

  function flush() {
    if (!write) write = persist().finally(() => {
      write = undefined
      if (refreshNeeded && !closed) {
        refreshNeeded = false
        void refresh()
      }
    })
    return write
  }

  function update(change: LibraryChange) {
    pending.value = [...pending.value, change]
    void flush()
  }

  function receivedSync() {
    if (!closed) channel?.postMessage('synced')
    void refresh()
  }
  if (channel) channel.onmessage = event => {
    void refresh()
    if (event.data === 'saved') afterSave?.()
  }
  onBeforeUnmount(() => {
    closed = true
    channel?.close()
  })

  return { library, ready, failed, pending, refresh, flush, update, receivedSync }
}
