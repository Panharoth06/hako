<script setup lang="ts">
defineProps<{
  title: string;
  description?: string;
}>();
</script>

<template>
  <header class="flex flex-wrap items-start justify-between gap-4">
    <div class="min-w-0">
      <h1 class="truncate text-page-title font-semibold tracking-[-0.02em] text-fg">
        {{ title }}
      </h1>
      <p v-if="description" class="mt-1 text-meta text-fg-muted">
        {{ description }}
      </p>
      <div v-if="$slots.meta" class="mt-2">
        <slot name="meta" />
      </div>
    </div>

    <div v-if="$slots.actions" class="flex shrink-0 flex-wrap items-center gap-2">
      <slot name="actions" />
    </div>
  </header>
</template>
