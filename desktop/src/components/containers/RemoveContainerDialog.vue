<script setup lang="ts">
import { ref, watch } from 'vue';
import Button from '@/components/ui/Button.vue';
import Checkbox from '@/components/ui/Checkbox.vue';
import Dialog from '@/components/ui/Dialog.vue';
import type { Container } from '@/types/ipc';

const props = defineProps<{
  open: boolean;
  containers: Container[];
  submitting?: boolean;
}>();

const emit = defineEmits<{
  'update:open': [value: boolean];
  confirm: [force: boolean];
}>();

const forceRemove = ref(false);

watch(
  () => props.open,
  (isOpen) => {
    if (isOpen) forceRemove.value = false;
  },
);
</script>

<template>
  <Dialog
    :open="props.open"
    :title="props.containers.length > 1 ? 'Remove Containers' : 'Remove Container'"
    description="Removed containers cannot be recovered unless recreated from their image."
    @update:open="emit('update:open', $event)"
  >
    <div class="space-y-3 text-body text-fg">
      <p v-if="props.containers.length === 1">
        Permanently remove
        <span class="font-semibold">{{ props.containers[0]?.name }}</span>
        (<span class="font-mono text-meta text-fg-muted">{{
          props.containers[0]?.id.slice(0, 12)
        }}</span
        >)?
      </p>
      <p v-else>
        Permanently remove
        <span class="font-semibold">{{ props.containers.length }} selected containers</span>?
      </p>

      <div
        class="flex items-center gap-2.5 rounded-control border border-border bg-surface-muted/60 px-3 py-2.5"
      >
        <Checkbox id="force-remove-checkbox" v-model="forceRemove" />
        <label for="force-remove-checkbox" class="text-meta text-fg-muted cursor-pointer">
          Force remove even if running (SIGKILL)
        </label>
      </div>
    </div>

    <template #footer>
      <Button variant="outline" @click="emit('update:open', false)">Cancel</Button>
      <Button
        variant="destructive"
        :disabled="props.submitting"
        @click="emit('confirm', forceRemove)"
      >
        {{ props.submitting ? 'Removing...' : 'Remove' }}
      </Button>
    </template>
  </Dialog>
</template>
