<script setup lang="ts">
import { TabsList } from 'reka-ui';
import { cn } from '@/lib/utils';

const props = defineProps<{
  ariaLabel?: string;
  class?: string;
}>();
</script>

<template>
  <TabsList
    :aria-label="props.ariaLabel"
    :class="
      cn(
        'inline-flex self-start items-center gap-0.5 rounded-control bg-surface-muted p-0.5 text-fg-muted',
        props.class,
      )
    "
  >
    <slot />
  </TabsList>
</template>
