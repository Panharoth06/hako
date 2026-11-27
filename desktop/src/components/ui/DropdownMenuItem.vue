<script setup lang="ts">
import { DropdownMenuItem } from 'reka-ui';
import { cn } from '@/lib/utils';

const props = withDefaults(
  defineProps<{
    disabled?: boolean;
    destructive?: boolean;
    class?: string;
  }>(),
  {
    disabled: false,
    destructive: false,
  },
);

const emit = defineEmits<{
  select: [];
}>();
</script>

<template>
  <DropdownMenuItem
    :disabled="props.disabled"
    :class="
      cn(
        'flex cursor-pointer select-none items-center gap-2 rounded-control px-2.5 py-1.5 text-meta font-medium outline-none transition-colors data-[highlighted]:bg-surface-muted data-[disabled]:pointer-events-none data-[disabled]:opacity-50',
        props.destructive ? 'text-danger data-[highlighted]:bg-danger-soft' : 'text-fg',
        props.class,
      )
    "
    @select="emit('select')"
  >
    <slot />
  </DropdownMenuItem>
</template>
