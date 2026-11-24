<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref } from 'vue'
import { Moon, Sun } from 'lucide-vue-next'

type Theme = 'dark' | 'light'
const storageKey = 'stillnote-theme'
const root = document.documentElement
const theme = ref<Theme>(root.dataset.theme === 'light' ? 'light' : 'dark')
const next = computed(() => theme.value === 'dark' ? 'light' : 'dark')

function apply(value: Theme) {
  theme.value = value
  root.dataset.theme = value
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', value === 'dark' ? '#07080d' : '#f4f5fa')
}

function toggle() {
  apply(next.value)
  try { localStorage.setItem(storageKey, theme.value) } catch { /* Theme still applies in this tab. */ }
}

function sync(event: StorageEvent) {
  if (event.key === storageKey || event.key === null) apply(event.newValue === 'light' ? 'light' : 'dark')
}

onMounted(() => window.addEventListener('storage', sync))
onUnmounted(() => window.removeEventListener('storage', sync))
</script>

<template>
  <button type="button" class="theme-toggle" :aria-label="`Switch to ${next} mode`" :title="`Switch to ${next} mode`" @click="toggle">
    <Sun v-if="theme === 'dark'" aria-hidden="true" /><Moon v-else aria-hidden="true" />
    <span>{{ next === 'light' ? 'Light' : 'Dark' }} mode</span>
  </button>
</template>
