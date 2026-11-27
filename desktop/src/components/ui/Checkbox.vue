<script setup lang="ts">
import { CheckboxIndicator, CheckboxRoot } from 'reka-ui';
import { Check, Minus } from 'lucide-vue-next';
import { cn } from '@/lib/utils';

const props = withDefaults(
  defineProps<{
    modelValue?: boolean | 'indeterminate';
    disabled?: boolean;
    id?: string;
    ariaLabel?: string;
    class?: string;
  }>(),
  {
    modelValue: false,
    disabled: false,
  },
);

const emit = defineEmits<{
  'update:modelValue': [value: boolean];
}>();
</script>

<template>
  <CheckboxRoot
    :id="props.id"
    :model-value="props.modelValue"
    :disabled="props.disabled"
    :aria-label="props.ariaLabel"
    :class="
      cn(
        'peer inline-flex h-4 w-4 shrink-0 items-center justify-center rounded border border-border-strong bg-surface text-accent-fg transition-colors hover:border-fg-subtle cursor-pointer disabled:cursor-not-allowed disabled:opacity-50 data-[state=checked]:border-accent data-[state=checked]:bg-accent data-[state=indeterminate]:border-accent data-[state=indeterminate]:bg-accent',
        props.class,
      )
    "
    @update:model-value="emit('update:modelValue', Boolean($event))"
  >
    <CheckboxIndicator class="flex items-center justify-center text-current">
      <Minus
        v-if="props.modelValue === 'indeterminate'"
        class="h-3 w-3 stroke-[2.5]"
        aria-hidden="true"
      />
      <Check v-else class="h-3 w-3 stroke-[2.5]" aria-hidden="true" />
    </CheckboxIndicator>
  </CheckboxRoot>
</template>
