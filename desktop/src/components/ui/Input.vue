<script setup lang="ts">
import { computed } from 'vue';
import { cn } from '@/lib/utils';

const props = withDefaults(
  defineProps<{
    modelValue?: string | number;
    type?: string;
    placeholder?: string;
    disabled?: boolean;
    required?: boolean;
    invalid?: boolean;
    id?: string;
    name?: string;
    autocomplete?: string;
    ariaLabel?: string;
    ariaDescribedby?: string;
    class?: string;
  }>(),
  {
    type: 'text',
    disabled: false,
    required: false,
    invalid: false,
  },
);

const emit = defineEmits<{
  'update:modelValue': [value: string];
}>();

const inputClasses = computed(() =>
  cn(
    'flex h-9 w-full rounded-control border bg-surface px-2.5 py-1.5 text-body text-fg placeholder:text-fg-subtle transition-colors disabled:cursor-not-allowed disabled:opacity-50',
    props.invalid
      ? 'border-danger-border hover:border-danger'
      : 'border-border hover:border-border-strong',
    'focus:border-accent',
    props.class,
  ),
);

function onInput(event: Event) {
  const target = event.target as HTMLInputElement;
  emit('update:modelValue', target.value);
}
</script>

<template>
  <input
    :id="props.id"
    :name="props.name"
    :type="props.type"
    :value="props.modelValue ?? ''"
    :placeholder="props.placeholder"
    :disabled="props.disabled"
    :required="props.required"
    :autocomplete="props.autocomplete"
    :aria-label="props.ariaLabel"
    :aria-describedby="props.ariaDescribedby"
    :aria-invalid="props.invalid ? 'true' : undefined"
    :class="inputClasses"
    @input="onInput"
  />
</template>
