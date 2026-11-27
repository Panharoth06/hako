<script setup lang="ts">
import type { Component } from 'vue';

withDefaults(
  defineProps<{
    title: string;
    description?: string;
    icon?: Component;
  }>(),
  {},
);
</script>

<template>
  <div class="flex flex-col items-center justify-center px-4 py-10 text-center">
    <div
      v-if="icon"
      class="mb-3 flex h-10 w-10 items-center justify-center rounded-control bg-surface-muted text-fg-subtle"
    >
      <component :is="icon" class="h-5 w-5" aria-hidden="true" />
    </div>
    <p class="text-body font-medium text-fg">{{ title }}</p>
    <p v-if="description" class="mt-1 max-w-sm text-meta text-fg-muted">
      {{ description }}
    </p>
    <div v-if="$slots.default" class="mt-4">
      <slot />
    </div>
  </div>
</template>
