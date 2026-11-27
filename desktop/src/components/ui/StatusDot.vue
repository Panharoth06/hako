<script setup lang="ts">
export type StatusTone = 'success' | 'warning' | 'danger' | 'info' | 'neutral' | 'accent';

const props = withDefaults(
  defineProps<{
    tone?: StatusTone;
    pulse?: boolean;
  }>(),
  {
    tone: 'neutral',
    pulse: false,
  },
);

const toneClasses: Record<StatusTone, string> = {
  success: 'bg-success',
  warning: 'bg-warning',
  danger: 'bg-danger',
  info: 'bg-info',
  neutral: 'bg-fg-subtle',
  accent: 'bg-accent',
};
</script>

<template>
  <span class="inline-flex min-w-0 items-center gap-2">
    <span class="relative flex h-2 w-2 shrink-0" aria-hidden="true">
      <span
        v-if="props.pulse"
        :class="[
          'absolute inline-flex h-full w-full animate-ping rounded-full opacity-40 motion-reduce:animate-none',
          toneClasses[props.tone],
        ]"
      />
      <span :class="['relative inline-flex h-2 w-2 rounded-full', toneClasses[props.tone]]" />
    </span>
    <span v-if="$slots.default" class="min-w-0 truncate">
      <slot />
    </span>
  </span>
</template>
