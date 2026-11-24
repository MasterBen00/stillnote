<script setup lang="ts">
import { nextTick, ref } from 'vue'
import { ArrowRight, KeyRound, LockKeyhole, X } from 'lucide-vue-next'
import { authenticate, ApiError, type User } from './api'

const emit = defineEmits<{ signedIn: [user: User] }>()
const dialog = ref<HTMLDialogElement>()
const username = ref('')
const password = ref('')
const mode = ref<'login' | 'register'>('login')
const error = ref('')
const busy = ref(false)
const online = ref(true)

async function show(initialUsername = '') {
  mode.value = 'login'
  username.value = initialUsername
  password.value = ''
  error.value = ''
  online.value = navigator.onLine
  await nextTick()
  dialog.value?.showModal()
}

function select(next: 'login' | 'register') {
  mode.value = next
  password.value = ''
  error.value = ''
}

async function submit() {
  if (busy.value) return
  busy.value = true
  error.value = ''
  try {
    const user = await authenticate(mode.value, username.value.trim(), password.value)
    password.value = ''
    dialog.value?.close()
    emit('signedIn', user)
  } catch (issue) {
    error.value = issue instanceof ApiError ? issue.message : 'Unable to connect. Try again when you’re online.'
  } finally {
    busy.value = false
  }
}
defineExpose({ show })
</script>

<template>
  <dialog ref="dialog" class="dialog auth-dialog" aria-labelledby="auth-heading" @cancel.prevent="!busy && dialog?.close()" @click.self="!busy && dialog?.close()">
    <div class="dialog-inner">
      <button class="icon-button dialog-close" aria-label="Close" :disabled="busy" @click="dialog?.close()"><X /></button>
      <div class="auth-mark"><LockKeyhole /></div>
      <h2 id="auth-heading">{{ mode === 'login' ? 'Sign in to Stillnote' : 'Create your account' }}</h2>
      <p>Sync your private notes across your devices.</p>
      <p class="shared-account"><KeyRound aria-hidden="true" /><span><strong>One account for Stillnote and Stillpage.</strong> {{ mode === 'login' ? 'Already use Stillpage? Sign in here with the same username and password.' : 'Your new account also signs you in to Stillpage.' }} <a href="https://stillpage.baniamin.com" target="_blank" rel="noopener">Open Stillpage</a></span></p>
      <div class="auth-tabs" aria-label="Account action">
        <button :aria-pressed="mode === 'login'" :disabled="busy" @click="select('login')">Sign in</button>
        <button :aria-pressed="mode === 'register'" :disabled="busy" @click="select('register')">Create account</button>
      </div>
      <form class="auth-form" @submit.prevent="submit">
        <label for="stillnote-username">Username</label>
        <input id="stillnote-username" v-model="username" autocomplete="username" autocapitalize="off" spellcheck="false"
          minlength="3" maxlength="32" required autofocus :disabled="busy" />
        <label for="stillnote-password">Password</label>
        <input id="stillnote-password" v-model="password" type="password" :autocomplete="mode === 'login' ? 'current-password' : 'new-password'"
          :minlength="mode === 'register' ? 15 : 1" maxlength="128" required :disabled="busy" />
        <p v-if="mode === 'register'" class="form-hint">Use 3–32 letters, numbers, hyphens or underscores for your username and at least 15 characters for your password. Save your password somewhere safe.</p>
        <p v-if="error" class="danger-text" role="alert">{{ error }}</p>
        <p v-else-if="!online" class="form-hint">You’ll need a connection to sign in.</p>
        <button type="submit" class="primary-button" :disabled="busy">{{ busy ? 'Connecting…' : mode === 'login' ? 'Sign in' : 'Create account' }} <ArrowRight /></button>
      </form>
    </div>
  </dialog>
</template>
