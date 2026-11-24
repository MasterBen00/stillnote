<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref, shallowRef } from 'vue'
import AuthDialog from './AuthDialog.vue'
import Workspace from './Workspace.vue'
import { currentUser, endSession, type User } from './api'

const deviceAccountKey = 'stillnote-device-account'
const account = shallowRef<User | null>(null)
const auth = ref<InstanceType<typeof AuthDialog>>()
const generation = ref(0)
const initialized = ref(false)
const signingOut = ref(false)
const accountError = ref('')
let identityCheck = 0

function remembered(): User | null {
  try {
    const data = JSON.parse(localStorage.getItem(deviceAccountKey) ?? 'null') as User | null
    return data && typeof data.id === 'string' && typeof data.username === 'string' ? data : null
  } catch {
    return null
  }
}

function setAccount(user: User | null, renew = false) {
  if (account.value?.id !== user?.id) generation.value++
  account.value = user
  try {
    if (user) {
      const previous = remembered()
      if (renew || previous?.id !== user.id || previous.username !== user.username) {
        localStorage.setItem(deviceAccountKey, JSON.stringify({ ...user, session: crypto.randomUUID() }))
      }
    }
    else localStorage.removeItem(deviceAccountKey)
  } catch {
    // The current browser tab can still be used without a remembered account.
  }
}

async function bootstrap() {
  const check = ++identityCheck
  const cached = remembered()
  try {
    const user = navigator.onLine ? await currentUser() : cached
    if (check === identityCheck) setAccount(user)
  } catch {
    if (check === identityCheck) setAccount(cached)
  } finally {
    if (check === identityCheck) initialized.value = true
  }
}

function onRemoteAccount(event: StorageEvent) {
  if (event.key !== deviceAccountKey) return
  ++identityCheck
  const user = remembered()
  generation.value++
  account.value = user
  initialized.value = true
}

function signedIn(user: User) {
  ++identityCheck
  generation.value++
  setAccount(user, true)
  accountError.value = ''
}

async function signOut() {
  const current = account.value
  if (!current || signingOut.value) return
  const check = identityCheck
  signingOut.value = true
  accountError.value = ''
  try {
    await endSession(current.id)
    if (check === identityCheck) setAccount(null)
  } catch {
    accountError.value = 'Could not sign out. Try again when you’re online.'
  } finally {
    signingOut.value = false
  }
}

function openAuth() {
  accountError.value = ''
  void auth.value?.show(account.value?.username)
}

onMounted(() => {
  window.addEventListener('storage', onRemoteAccount)
  void bootstrap()
})
onBeforeUnmount(() => window.removeEventListener('storage', onRemoteAccount))
</script>

<template>
  <div class="stillnote-app">
    <Workspace v-if="initialized" :key="generation" :account="account" :signing-out="signingOut" :account-error="accountError"
      @signin="openAuth" @signout="signOut" />
    <div v-else class="workspace-loading" role="status"><img src="/icon.svg" alt="" /> Opening Stillnote…</div>
    <AuthDialog ref="auth" @signed-in="signedIn" />
  </div>
</template>
