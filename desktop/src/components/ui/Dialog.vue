<script setup lang="ts">
import {
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogOverlay,
  DialogPortal,
  DialogRoot,
  DialogTitle,
} from 'reka-ui';
import { X } from 'lucide-vue-next';
import { cn } from '@/lib/utils';

const props = withDefaults(
  defineProps<{
    open: boolean;
    title: string;
    description?: string;
    headerless?: boolean;
    class?: string;
  }>(),
  {
    headerless: false,
  },
);

const emit = defineEmits<{
  'update:open': [value: boolean];
}>();
</script>

<template>
  <DialogRoot :open="props.open" @update:open="emit('update:open', $event)">
    <DialogPortal>
      <DialogOverlay class="fixed inset-0 z-50 bg-black/45" />
      <DialogContent
        :class="
          cn(
            'fixed left-1/2 top-1/2 z-50 w-[calc(100vw-2rem)] max-w-lg -translate-x-1/2 -translate-y-1/2 rounded-panel border border-border-strong bg-surface-elevated p-5 text-fg shadow-overlay focus:outline-none',
            props.class,
          )
        "
      >
        <template v-if="props.headerless">
          <DialogTitle class="sr-only">{{ props.title }}</DialogTitle>
          <DialogDescription v-if="props.description" class="sr-only">
            {{ props.description }}
          </DialogDescription>
        </template>

        <div v-else class="flex items-start justify-between gap-4">
          <div class="min-w-0">
            <DialogTitle class="text-section font-semibold text-fg">
              {{ props.title }}
            </DialogTitle>
            <DialogDescription v-if="props.description" class="mt-1 text-meta text-fg-muted">
              {{ props.description }}
            </DialogDescription>
          </div>
          <DialogClose
            class="-mr-1 -mt-0.5 inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-control text-fg-subtle transition-colors hover:bg-surface-muted hover:text-fg cursor-pointer"
            aria-label="Close dialog"
          >
            <X class="h-4 w-4" aria-hidden="true" />
          </DialogClose>
        </div>

        <div :class="props.headerless ? '' : 'mt-4'">
          <slot />
        </div>

        <div
          v-if="$slots.footer"
          class="mt-5 flex items-center justify-end gap-2 border-t border-border pt-4"
        >
          <slot name="footer" />
        </div>
      </DialogContent>
    </DialogPortal>
  </DialogRoot>
</template>
