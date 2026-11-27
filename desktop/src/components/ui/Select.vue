<script setup lang="ts">
import {
  SelectContent,
  SelectItem,
  SelectItemIndicator,
  SelectItemText,
  SelectPortal,
  SelectRoot,
  SelectTrigger,
  SelectValue,
  SelectViewport,
} from 'reka-ui';
import { computed } from 'vue';
import { Check, ChevronDown } from 'lucide-vue-next';
import { cn } from '@/lib/utils';

export interface SelectOption {
  value: string;
  label: string;
  description?: string;
  disabled?: boolean;
}

const props = withDefaults(
  defineProps<{
    modelValue?: string;
    options: SelectOption[];
    placeholder?: string;
    disabled?: boolean;
    id?: string;
    ariaLabel?: string;
    variant?: 'default' | 'toolbar';
    class?: string;
  }>(),
  {
    placeholder: 'Select...',
    disabled: false,
    variant: 'default',
  },
);

const emit = defineEmits<{
  'update:modelValue': [value: string];
}>();

const triggerClasses = computed(() =>
  cn(
    'inline-flex min-h-9 w-full items-center justify-between gap-2 rounded-control px-2.5 py-1 text-body text-fg transition-colors disabled:cursor-not-allowed disabled:opacity-50 cursor-pointer',
    props.variant === 'toolbar'
      ? 'border border-transparent bg-transparent hover:bg-surface-muted data-[state=open]:bg-surface-muted'
      : 'border border-border bg-surface hover:border-border-strong',
    props.class,
  ),
);

function onValueChange(value: unknown) {
  if (typeof value === 'string') {
    emit('update:modelValue', value);
  }
}
</script>

<template>
  <SelectRoot
    :model-value="props.modelValue"
    :disabled="props.disabled"
    @update:model-value="onValueChange"
  >
    <SelectTrigger :id="props.id" :aria-label="props.ariaLabel" :class="triggerClasses">
      <SelectValue :placeholder="props.placeholder" class="truncate text-left" />
      <ChevronDown class="h-3.5 w-3.5 shrink-0 text-fg-subtle" aria-hidden="true" />
    </SelectTrigger>

    <SelectPortal>
      <SelectContent
        position="popper"
        :side-offset="6"
        class="z-50 max-h-64 min-w-[var(--reka-select-trigger-width)] overflow-hidden rounded-panel border border-border-strong bg-surface-elevated p-1.5 text-fg shadow-menu"
      >
        <SelectViewport class="dv-scroll">
          <SelectItem
            v-for="opt in props.options"
            :key="opt.value"
            :value="opt.value"
            :disabled="opt.disabled"
            class="relative flex cursor-pointer select-none items-center justify-between gap-2 rounded-control px-2.5 py-1.5 text-body outline-none data-[highlighted]:bg-surface-muted data-[disabled]:pointer-events-none data-[disabled]:opacity-50"
          >
            <div class="min-w-0">
              <SelectItemText class="block truncate">{{ opt.label }}</SelectItemText>
              <span v-if="opt.description" class="block truncate text-2xs text-fg-subtle">
                {{ opt.description }}
              </span>
            </div>
            <SelectItemIndicator class="shrink-0 text-accent">
              <Check class="h-3.5 w-3.5" aria-hidden="true" />
            </SelectItemIndicator>
          </SelectItem>
        </SelectViewport>
      </SelectContent>
    </SelectPortal>
  </SelectRoot>
</template>
