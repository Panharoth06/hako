<script setup lang="ts">
import { ref } from 'vue';
import {
  PopoverContent,
  PopoverPortal,
  PopoverRoot,
  PopoverTrigger,
  TooltipContent,
  TooltipPortal,
  TooltipProvider,
  TooltipRoot,
  TooltipTrigger,
} from 'reka-ui';
import { cn } from '@/lib/utils';

const props = withDefaults(
  defineProps<{
    label: string;
    shortText: string;
    longText?: string;
    side?: 'top' | 'right' | 'bottom' | 'left';
    class?: string;
  }>(),
  {
    side: 'top',
  },
);

const popoverOpen = ref(false);
const tooltipOpen = ref(false);

function handleTooltipOpenChange(next: boolean) {
  tooltipOpen.value = popoverOpen.value ? false : next;
}

function handlePopoverOpenChange(next: boolean) {
  popoverOpen.value = next;
  if (next) {
    tooltipOpen.value = false;
  }
}

function handleButtonKeydown(event: KeyboardEvent) {
  if (event.key === 'Escape' && popoverOpen.value) {
    event.stopPropagation();
    popoverOpen.value = false;
  }
}
</script>

<template>
  <PopoverRoot :open="popoverOpen" @update:open="handlePopoverOpenChange">
    <TooltipProvider :delay-duration="120">
      <TooltipRoot :open="tooltipOpen" @update:open="handleTooltipOpenChange">
        <TooltipTrigger as-child>
          <PopoverTrigger as-child>
            <button
              type="button"
              :aria-label="props.label"
              :aria-expanded="popoverOpen"
              :class="
                cn(
                  'inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full border border-border-strong bg-transparent text-2xs font-semibold leading-none text-fg-subtle transition-colors hover:border-accent hover:text-accent cursor-pointer',
                  props.class,
                )
              "
              @keydown="handleButtonKeydown"
            >
              <span aria-hidden="true">!</span>
            </button>
          </PopoverTrigger>
        </TooltipTrigger>
        <TooltipPortal>
          <TooltipContent
            :side="props.side"
            :side-offset="8"
            class="z-50 max-w-xs rounded-control border border-border-strong bg-surface-elevated px-2.5 py-1.5 text-meta text-fg shadow-menu"
          >
            {{ props.shortText }}
          </TooltipContent>
        </TooltipPortal>
      </TooltipRoot>
    </TooltipProvider>

    <PopoverPortal>
      <PopoverContent
        :side="props.side"
        :side-offset="10"
        class="z-50 w-72 rounded-panel border border-border-strong bg-surface-elevated p-3 text-meta leading-relaxed text-fg shadow-menu focus:outline-none"
      >
        <p class="font-medium text-fg">{{ props.shortText }}</p>
        <p v-if="props.longText" class="mt-1.5 text-fg-muted">
          {{ props.longText }}
        </p>
        <div v-if="$slots.default" class="mt-1.5 text-fg-muted">
          <slot />
        </div>
      </PopoverContent>
    </PopoverPortal>
  </PopoverRoot>
</template>
