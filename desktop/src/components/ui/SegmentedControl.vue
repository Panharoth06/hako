<script setup lang="ts">
import { RadioGroupItem, RadioGroupRoot } from 'reka-ui';
import { cn } from '@/lib/utils';

export interface SegmentedOption {
  value: string;
  label: string;
  disabled?: boolean;
}

const props = withDefaults(
  defineProps<{
    modelValue: string;
    options: SegmentedOption[];
    ariaLabel: string;
    disabled?: boolean;
    class?: string;
  }>(),
  {
    disabled: false,
  },
);

const emit = defineEmits<{
  'update:modelValue': [value: string];
}>();

function onValueChange(value: unknown) {
  if (typeof value === 'string') {
    emit('update:modelValue', value);
  }
}
</script>

<template>
  <RadioGroupRoot
    :model-value="props.modelValue"
    :disabled="props.disabled"
    :aria-label="props.ariaLabel"
    :class="
      cn(
        'inline-flex items-center gap-0.5 rounded-control border border-border bg-surface-muted p-0.5',
        props.class,
      )
    "
    @update:model-value="onValueChange"
  >
    <RadioGroupItem
      v-for="opt in props.options"
      :key="opt.value"
      :value="opt.value"
      :disabled="opt.disabled"
      class="inline-flex min-h-7 cursor-pointer items-center justify-center whitespace-nowrap rounded-badge border border-transparent px-2.5 py-1 font-mono text-2xs font-medium text-fg-muted transition-colors hover:text-fg disabled:pointer-events-none disabled:opacity-50 data-[state=checked]:border-border data-[state=checked]:bg-surface data-[state=checked]:text-fg"
    >
      {{ opt.label }}
    </RadioGroupItem>
  </RadioGroupRoot>
</template>
