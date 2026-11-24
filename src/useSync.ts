import { onBeforeUnmount, onMounted, ref } from 'vue'
import { ApiError, pullLibrary, pushLibrary, type RemoteLibrary } from './api'
import { reconcileLibraries, sameLibrary } from './reconcile'
import { changeReplica } from './storage'

export function useSync(account: string | undefined, onChange: () => void) {
  const status = ref<'idle' | 'offline' | 'pending' | 'syncing' | 'synced' | 'reauth' | 'too-large' | 'error'>('idle')
  let inFlight: Promise<void> | undefined
  let debounce: ReturnType<typeof setTimeout> | undefined
  let interval: ReturnType<typeof setInterval> | undefined
  let stopped = false

  async function exchange(accountId: string) {
    if (!navigator.onLine) {
      status.value = 'offline'
      return
    }
    status.value = 'syncing'
    try {
      for (let attempt = 0; attempt < 4 && !stopped; attempt++) {
        const initial = await changeReplica(accountId)
        let remote: RemoteLibrary = await pullLibrary(accountId)
        // Another browser tab has already committed a more recent revision to IndexedDB.
        if (remote.revision < initial.revision) continue
        const next = reconcileLibraries(initial.base, initial.library, remote.library)
        if (!sameLibrary(next, remote.library)) {
          if (stopped) return
          const result = await pushLibrary(accountId, { revision: remote.revision, library: next })
          if (result.conflict) continue
          remote = result
        }

        const current = await changeReplica(accountId, updated => {
          if (updated.revision > remote.revision) return updated
          if (updated.revision === remote.revision && !sameLibrary(updated.base, initial.base)) return updated
          const library = reconcileLibraries(initial.library, updated.library, remote.library)
          return { library, base: remote.library, revision: remote.revision }
        })
        if (stopped) return
        onChange()
        if (sameLibrary(current.library, current.base)) {
          status.value = 'synced'
          return
        }
      }
      status.value = 'error'
    } catch (error) {
      if (!stopped) {
        if (error instanceof ApiError && [401, 403, 409].includes(error.status)) status.value = 'reauth'
        else if (error instanceof ApiError && error.status === 413) status.value = 'too-large'
        else status.value = !navigator.onLine || error instanceof TypeError ? 'offline' : 'error'
      }
    }
  }

  function run() {
    if (!account || stopped || status.value === 'reauth') return Promise.resolve()
    if (!inFlight) inFlight = exchange(account).finally(() => { inFlight = undefined })
    return inFlight
  }

  function schedule() {
    if (!account || stopped || status.value === 'reauth') return
    if (!inFlight) status.value = navigator.onLine ? 'pending' : 'offline'
    clearTimeout(debounce)
    debounce = setTimeout(() => { void run() }, 420)
  }

  function wake() {
    if (document.visibilityState === 'visible') void run()
  }

  function wentOffline() {
    if (status.value !== 'reauth') status.value = 'offline'
  }

  onMounted(() => {
    if (!account) return
    void run()
    window.addEventListener('online', wake)
    window.addEventListener('offline', wentOffline)
    window.addEventListener('focus', wake)
    document.addEventListener('visibilitychange', wake)
    interval = setInterval(wake, 15000)
  })
  onBeforeUnmount(() => {
    stopped = true
    window.removeEventListener('online', wake)
    window.removeEventListener('offline', wentOffline)
    window.removeEventListener('focus', wake)
    document.removeEventListener('visibilitychange', wake)
    clearInterval(interval)
    clearTimeout(debounce)
  })

  return { status, schedule, run }
}
