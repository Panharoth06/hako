<script setup lang="ts">
import { computed } from 'vue';
import type { AccentPreference } from '@/types/ipc';

const props = withDefaults(
  defineProps<{
    mode: 'light' | 'dark' | 'system';
    accent?: AccentPreference;
  }>(),
  {
    accent: 'monochrome',
  },
);

const accentColor = computed(() => {
  switch (props.accent) {
    case 'steel':
      return props.mode === 'dark' ? '#38bdf8' : '#0369a1';
    case 'teal':
      return props.mode === 'dark' ? '#2dd4bf' : '#0f766e';
    case 'amber':
      return props.mode === 'dark' ? '#fbbf24' : '#b45309';
    default:
      return props.mode === 'dark' ? '#ffffff' : '#000000';
  }
});

const systemBarColor = computed(() => {
  switch (props.accent) {
    case 'steel':
      return '#0284c7';
    case 'teal':
      return '#0d9488';
    case 'amber':
      return '#d97706';
    default:
      return '#737373';
  }
});
</script>

<template>
  <div
    v-if="props.mode === 'system'"
    class="dv-theme-preview dv-theme-preview--system"
    aria-hidden="true"
  >
    <span class="dv-theme-preview__half dv-theme-preview__half--light" />
    <span class="dv-theme-preview__half dv-theme-preview__half--dark" />
    <span class="dv-theme-preview__system-accent" :style="{ background: systemBarColor }" />
  </div>

  <div
    v-else
    class="dv-theme-preview"
    :class="`dv-theme-preview--${props.mode}`"
    :style="{ '--pv-accent': accentColor }"
    aria-hidden="true"
  >
    <div class="dv-theme-preview__sidebar">
      <span class="dv-theme-preview__navline dv-theme-preview__navline--active" />
      <span class="dv-theme-preview__navline" />
      <span class="dv-theme-preview__navline" />
    </div>
    <div class="dv-theme-preview__body">
      <span class="dv-theme-preview__topbar" />
      <span class="dv-theme-preview__row" />
      <span class="dv-theme-preview__row" />
      <span class="dv-theme-preview__accent" />
    </div>
  </div>
</template>
