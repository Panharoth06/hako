<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref } from 'vue';
import { Search, X } from 'lucide-vue-next';
import Input from '@/components/ui/Input.vue';
import Kbd from '@/components/ui/Kbd.vue';
import { cn } from '@/lib/utils';

const props = withDefaults(
  defineProps<{
    modelValue?: string;
    placeholder?: string;
    ariaLabel?: string;
    matchCount?: number;
    totalCount?: number;
    slashFocus?: boolean;
    inputClass?: string;
    class?: string;
  }>(),
  {
    modelValue: '',
    placeholder: 'Search...',
    ariaLabel: 'Search',
    slashFocus: false,
  },
);

const emit = defineEmits<{
  'update:modelValue': [value: string];
}>();

const inputComponentRef = ref<InstanceType<typeof Input> | null>(null);
const isFocused = ref(false);

const hasQuery = computed(() => props.modelValue.length > 0);
const showCounts = computed(
  () =>
    hasQuery.value &&
    props.matchCount !== undefined &&
    props.totalCount !== undefined &&
    props.totalCount > 0,
);

const rightPaddingClass = computed(() => {
  if (showCounts.value) return 'pr-24';
  if (hasQuery.value || props.slashFocus) return 'pr-9';
  return '';
});

function focusInput() {
  const el = inputComponentRef.value?.$el;
  if (el instanceof HTMLInputElement) {
    el.focus();
  }
}

function clearQuery() {
  emit('update:modelValue', '');
  focusInput();
}

function handleInputKeydown(event: KeyboardEvent) {
  if (event.key === 'Escape' && hasQuery.value) {
    event.preventDefault();
    event.stopPropagation();
    emit('update:modelValue', '');
  }
}

function isEditableTarget(target: unknown): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  return (
    tag === 'INPUT' ||
    tag === 'TEXTAREA' ||
    tag === 'SELECT' ||
    target.isContentEditable ||
    Boolean(target.closest('[contenteditable="true"]'))
  );
}

function handleWindowKeydown(event: KeyboardEvent) {
  if (!props.slashFocus) return;
  if (event.key !== '/' || event.metaKey || event.ctrlKey || event.altKey) return;
  if (isEditableTarget(event.target)) return;
  if (typeof document !== 'undefined' && document.querySelector('[role="dialog"]')) return;
  event.preventDefault();
  focusInput();
}

onMounted(() => {
  if (typeof window !== 'undefined' && props.slashFocus) {
    window.addEventListener('keydown', handleWindowKeydown);
  }
});

onUnmounted(() => {
  if (typeof window !== 'undefined') {
    window.removeEventListener('keydown', handleWindowKeydown);
  }
});

defineExpose({
  focus: focusInput,
});
</script>

<template>
  <div :class="cn('relative flex items-center', props.class)">
    <Search
      class="pointer-events-none absolute left-2.5 h-3.5 w-3.5 text-fg-subtle"
      aria-hidden="true"
    />
    <Input
      ref="inputComponentRef"
      :model-value="props.modelValue"
      :placeholder="props.placeholder"
      :aria-label="props.ariaLabel"
      :class="cn('pl-8', rightPaddingClass, props.inputClass)"
      @update:model-value="emit('update:modelValue', $event)"
      @focus="isFocused = true"
      @blur="isFocused = false"
      @keydown="handleInputKeydown"
    />

    <div class="absolute right-2 flex items-center gap-1.5">
      <span
        v-if="showCounts"
        class="pointer-events-none font-mono text-3xs text-fg-subtle tabular-nums"
      >
        {{ props.matchCount }}/{{ props.totalCount }}
      </span>

      <button
        v-if="hasQuery"
        type="button"
        aria-label="Clear search"
        class="inline-flex h-5 w-5 items-center justify-center rounded-badge text-fg-subtle transition-colors hover:bg-surface-muted hover:text-fg cursor-pointer"
        @click="clearQuery"
      >
        <X class="h-3.5 w-3.5" aria-hidden="true" />
      </button>

      <Kbd
        v-else-if="props.slashFocus && !isFocused"
        class="pointer-events-none hidden sm:inline-flex"
        aria-hidden="true"
      >
        /
      </Kbd>
    </div>
  </div>
</template>
