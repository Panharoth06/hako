<script setup lang="ts">
import { computed } from 'vue';
import InfoDisclosure from '@/components/ui/InfoDisclosure.vue';
import Skeleton from '@/components/ui/Skeleton.vue';
import { cn } from '@/lib/utils';

const props = withDefaults(
  defineProps<{
    title: string;
    value: string;
    valueDetail?: string;
    subtitle?: string;
    excludedNote?: string;
    infoText?: string;
    loading?: boolean;
    barPercent?: number;
    barTone?: 'accent' | 'success' | 'warning';
    class?: string;
  }>(),
  {
    barTone: 'accent',
  },
);

const barWidth = computed(() => {
  const value = props.barPercent ?? 0;
  return `${Math.max(0, Math.min(100, value))}%`;
});

const barToneClass = computed(() => {
  switch (props.barTone) {
    case 'success':
      return 'bg-success';
    case 'warning':
      return 'bg-warning';
    default:
      return 'bg-accent';
  }
});
</script>

<template>
  <div :class="cn('flex min-h-30 flex-col p-4 xl:p-5', props.class)">
    <div v-if="props.loading" class="space-y-3">
      <Skeleton class="h-3 w-24" />
      <Skeleton class="h-7 w-24" />
      <Skeleton class="h-2 w-full" />
      <Skeleton class="h-3 w-32" />
    </div>

    <template v-else>
      <div class="flex items-center justify-between gap-2">
        <span class="text-3xs font-semibold uppercase tracking-widest text-fg-subtle">
          {{ props.title }}
        </span>
        <InfoDisclosure
          v-if="props.infoText"
          :label="`About ${props.title}`"
          :short-text="props.infoText"
        />
      </div>

      <div class="mt-2 flex flex-wrap items-baseline gap-x-1.5 gap-y-0.5">
        <span class="font-mono text-2xl font-semibold tracking-tight text-fg tabular-nums">
          {{ props.value }}
        </span>
        <span v-if="props.valueDetail" class="font-mono text-meta text-fg-subtle">
          {{ props.valueDetail }}
        </span>
      </div>

      <div
        v-if="props.barPercent !== undefined"
        class="mt-3 h-1 w-full overflow-hidden rounded-full bg-surface-muted"
      >
        <div
          :class="['h-full rounded-full transition-[width] duration-300', barToneClass]"
          :style="{ width: barWidth }"
        />
      </div>

      <div class="mt-2 flex flex-wrap items-center justify-between gap-2 text-2xs">
        <span v-if="props.subtitle" class="text-fg-subtle">{{ props.subtitle }}</span>
        <span v-if="props.excludedNote" class="inline-flex items-center gap-1.5 text-warning">
          <span class="h-1.5 w-1.5 rounded-full bg-warning" aria-hidden="true" />
          {{ props.excludedNote }}
        </span>
      </div>
    </template>
  </div>
</template>
