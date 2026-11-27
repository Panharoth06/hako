<script setup lang="ts">
import { TabsRoot } from 'reka-ui';
import { cn } from '@/lib/utils';

const props = defineProps<{
  modelValue?: string;
  defaultValue?: string;
  orientation?: 'horizontal' | 'vertical';
  class?: string;
}>();

const emit = defineEmits<{
  'update:modelValue': [value: string];
}>();

function onUpdate(val: unknown) {
  if (typeof val === 'string') {
    emit('update:modelValue', val);
  }
}
</script>

<template>
  <TabsRoot
    :model-value="props.modelValue"
    :default-value="props.defaultValue"
    :orientation="props.orientation"
    :class="cn('flex flex-col', props.class)"
    @update:model-value="onUpdate"
  >
    <slot />
  </TabsRoot>
</template>
