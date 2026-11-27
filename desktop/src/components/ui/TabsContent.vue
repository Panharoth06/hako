<script setup lang="ts">
import { TabsContent } from 'reka-ui';
import { cn } from '@/lib/utils';

const props = defineProps<{
  value: string;
  class?: string;
}>();
</script>

<template>
  <TabsContent :value="props.value" class="mt-4 focus:outline-none">
    <div :class="cn('w-full', props.class)">
      <slot />
    </div>
  </TabsContent>
</template>
