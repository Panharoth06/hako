<script setup lang="ts">
import { Trash2 } from 'lucide-vue-next';
import Button from '@/components/ui/Button.vue';
import Dialog from '@/components/ui/Dialog.vue';
import ErrorBanner from '@/components/ui/ErrorBanner.vue';
import type { AppError, DockerNetwork } from '@/types/ipc';

const props = defineProps<{
  open: boolean;
  network: DockerNetwork | null;
  submitting?: boolean;
  error?: AppError | null;
}>();

const emit = defineEmits<{
  'update:open': [value: boolean];
  confirm: [];
}>();
</script>

<template>
  <Dialog
    :open="props.open"
    title="Remove Network"
    description="Delete this user-defined Docker network."
    @update:open="emit('update:open', $event)"
  >
    <div v-if="props.network" class="space-y-3 text-body text-fg">
      <p>
        Remove network <span class="font-mono font-semibold">{{ props.network.name }}</span>?
      </p>

      <div
        v-if="props.network.containers.length > 0"
        class="rounded-control border border-warning-border bg-warning-soft px-3 py-2.5 text-meta text-fg"
      >
        Active endpoints attached:
        <span class="font-mono font-medium">
          {{ props.network.containers.map((c) => c.containerName).join(', ') }}
        </span>
        . Disconnect containers in Inspect before removing.
      </div>

      <ErrorBanner v-if="props.error" :error="props.error" />
    </div>

    <template #footer>
      <Button variant="outline" @click="emit('update:open', false)">Cancel</Button>
      <Button
        variant="destructive"
        :disabled="props.submitting || (props.network?.containers.length ?? 0) > 0"
        @click="emit('confirm')"
      >
        <Trash2 class="h-3.5 w-3.5" aria-hidden="true" />
        {{ props.submitting ? 'Removing...' : 'Remove Network' }}
      </Button>
    </template>
  </Dialog>
</template>
