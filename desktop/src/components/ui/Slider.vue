<script setup lang="ts">
import { SliderRange, SliderRoot, SliderThumb, SliderTrack } from 'reka-ui';
import { cn } from '@/lib/utils';

const props = withDefaults(
  defineProps<{
    modelValue: number;
    min?: number;
    max?: number;
    step?: number;
    disabled?: boolean;
    ariaLabel: string;
    class?: string;
  }>(),
  {
    min: 0,
    max: 100,
    step: 1,
    disabled: false,
  },
);

const emit = defineEmits<{
  'update:modelValue': [value: number];
}>();

function handleUpdate(values: number[] | undefined) {
  const next = values?.[0];
  if (typeof next === 'number' && Number.isFinite(next)) {
    emit('update:modelValue', next);
  }
}
</script>

<template>
  <SliderRoot
    :model-value="[props.modelValue]"
    :min="props.min"
    :max="props.max"
    :step="props.step"
    :disabled="props.disabled"
    :class="
      cn(
        'relative flex w-full touch-none select-none items-center py-2 disabled:pointer-events-none disabled:opacity-50',
        props.class,
      )
    "
    @update:model-value="handleUpdate"
  >
    <SliderTrack
      class="relative h-1.5 w-full grow overflow-hidden rounded-full bg-surface-muted border border-border"
    >
      <SliderRange class="absolute h-full bg-accent" />
    </SliderTrack>
    <SliderThumb
      :aria-label="props.ariaLabel"
      class="block h-4 w-4 cursor-pointer rounded-full border-2 border-accent bg-surface shadow-sm transition-colors hover:bg-surface-muted focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
    />
  </SliderRoot>
</template>
