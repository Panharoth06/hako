<script setup lang="ts">
import {
  DropdownMenuContent,
  DropdownMenuPortal,
  DropdownMenuRoot,
  DropdownMenuTrigger,
} from 'reka-ui';
import Tooltip from '@/components/ui/Tooltip.vue';
import { cn } from '@/lib/utils';

const props = withDefaults(
  defineProps<{
    align?: 'start' | 'center' | 'end';
    side?: 'top' | 'right' | 'bottom' | 'left';
    tooltip?: string;
    tooltipSide?: 'top' | 'right' | 'bottom' | 'left';
    class?: string;
  }>(),
  {
    align: 'end',
    side: 'bottom',
    tooltipSide: 'top',
  },
);
</script>

<template>
  <DropdownMenuRoot>
    <Tooltip v-if="props.tooltip" :text="props.tooltip" :side="props.tooltipSide">
      <DropdownMenuTrigger as-child>
        <slot name="trigger" />
      </DropdownMenuTrigger>
    </Tooltip>
    <DropdownMenuTrigger v-else as-child>
      <slot name="trigger" />
    </DropdownMenuTrigger>
    <DropdownMenuPortal>
      <DropdownMenuContent
        :align="props.align"
        :side="props.side"
        :side-offset="6"
        :class="
          cn(
            'z-50 min-w-44 rounded-panel border border-border-strong bg-surface-elevated p-1.5 text-fg shadow-menu focus:outline-none',
            props.class,
          )
        "
      >
        <slot />
      </DropdownMenuContent>
    </DropdownMenuPortal>
  </DropdownMenuRoot>
</template>
