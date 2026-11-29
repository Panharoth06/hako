<script setup lang="ts">
import { TabsContent } from 'reka-ui';
import { cn } from '@/lib/utils';

const props = defineProps<{
  value: string;
  class?: string;
  fillHeight?: boolean;
  scrollable?: boolean;
}>();
</script>

<template>
  <TabsContent
    :value="props.value"
    :class="
      cn(
        'mt-4 focus:outline-none data-[state=inactive]:hidden',
        props.fillHeight && 'min-h-0 flex-1 data-[state=active]:flex data-[state=active]:flex-col',
        props.scrollable && 'min-h-0 flex-1 overflow-y-auto dv-scroll',
      )
    "
  >
    <div :class="cn('w-full', props.fillHeight && 'flex min-h-0 flex-1 flex-col', props.class)">
      <slot />
    </div>
  </TabsContent>
</template>
