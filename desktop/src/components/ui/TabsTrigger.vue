<script setup lang="ts">
import { TabsTrigger } from 'reka-ui';
import { cn } from '@/lib/utils';

const props = defineProps<{
  value: string;
  disabled?: boolean;
  class?: string;
}>();
</script>

<template>
  <TabsTrigger
    :value="props.value"
    :disabled="props.disabled"
    :class="
      cn(
        'inline-flex min-h-7 items-center justify-center gap-1.5 whitespace-nowrap rounded-badge border border-transparent px-2.5 py-1 text-meta font-medium text-fg-muted transition-colors hover:text-fg disabled:pointer-events-none disabled:opacity-50 cursor-pointer data-[state=active]:border-border data-[state=active]:bg-surface data-[state=active]:text-fg',
        props.class,
      )
    "
  >
    <slot />
  </TabsTrigger>
</template>
