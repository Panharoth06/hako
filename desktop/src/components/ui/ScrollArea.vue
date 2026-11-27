<script setup lang="ts">
import {
  ScrollAreaCorner,
  ScrollAreaRoot,
  ScrollAreaScrollbar,
  ScrollAreaThumb,
  ScrollAreaViewport,
} from 'reka-ui';
import { cn } from '@/lib/utils';

const props = defineProps<{
  class?: string;
  viewportClass?: string;
}>();
</script>

<template>
  <ScrollAreaRoot :class="cn('relative overflow-hidden', props.class)">
    <ScrollAreaViewport
      :class="cn('h-full w-full rounded-[inherit] dv-scroll', props.viewportClass)"
    >
      <slot />
    </ScrollAreaViewport>
    <ScrollAreaScrollbar
      orientation="vertical"
      class="flex touch-none select-none p-0.5 w-2.5 border-l border-transparent"
    >
      <ScrollAreaThumb class="relative flex-1 rounded-full bg-border-strong hover:bg-fg-subtle" />
    </ScrollAreaScrollbar>
    <ScrollAreaScrollbar
      orientation="horizontal"
      class="flex touch-none select-none flex-col p-0.5 h-2.5 border-t border-transparent"
    >
      <ScrollAreaThumb class="relative flex-1 rounded-full bg-border-strong hover:bg-fg-subtle" />
    </ScrollAreaScrollbar>
    <ScrollAreaCorner />
  </ScrollAreaRoot>
</template>
