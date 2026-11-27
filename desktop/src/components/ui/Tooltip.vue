<script setup lang="ts">
import {
  TooltipContent,
  TooltipPortal,
  TooltipProvider,
  TooltipRoot,
  TooltipTrigger,
} from 'reka-ui';
import { cn } from '@/lib/utils';

const props = withDefaults(
  defineProps<{
    text: string;
    open?: boolean;
    disabled?: boolean;
    side?: 'top' | 'right' | 'bottom' | 'left';
    delayDuration?: number;
    class?: string;
  }>(),
  {
    open: undefined,
    disabled: false,
    side: 'top',
    delayDuration: 150,
  },
);

const emit = defineEmits<{
  'update:open': [value: boolean];
}>();
</script>

<template>
  <TooltipProvider :delay-duration="props.delayDuration">
    <TooltipRoot
      :open="props.open"
      :disabled="props.disabled"
      @update:open="emit('update:open', $event)"
    >
      <TooltipTrigger as-child>
        <slot />
      </TooltipTrigger>
      <TooltipPortal>
        <TooltipContent
          :side="props.side"
          :side-offset="8"
          :class="
            cn(
              'z-50 max-w-xs rounded-control border border-border-strong bg-surface-elevated px-2.5 py-1.5 text-meta text-fg shadow-menu',
              props.class,
            )
          "
        >
          {{ props.text }}
        </TooltipContent>
      </TooltipPortal>
    </TooltipRoot>
  </TooltipProvider>
</template>
