<script setup lang="ts">
import { ref, watch } from 'vue';
import Button from '@/components/ui/Button.vue';
import Checkbox from '@/components/ui/Checkbox.vue';
import Dialog from '@/components/ui/Dialog.vue';
import ErrorBanner from '@/components/ui/ErrorBanner.vue';
import type { AppError, DockerImage } from '@/types/ipc';

const props = defineProps<{
  open: boolean;
  image: DockerImage | null;
  submitting?: boolean;
  error?: AppError | null;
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
    title="Remove Image"
    description="Delete this image manifest and unreferenced layers from the host."
    @update:open="emit('update:open', $event)"
  >
    <div v-if="props.image" class="space-y-3 text-body text-fg">
      <p>
        Remove
        <span class="font-mono font-semibold">
          {{ props.image.repoTags[0] || props.image.id.replace(/^sha256:/, '').slice(0, 12) }}
        </span>
        ?
      </p>

      <div
        v-if="props.image.containersCount > 0"
        class="rounded-control border border-warning-border bg-warning-soft px-3 py-2.5 text-meta text-fg"
      >
        Referenced by
        <span class="font-mono font-medium">{{ props.image.containerNames.join(', ') }}</span>.
        Enable force remove to untag.
      </div>

      <div
        class="flex items-center gap-2.5 rounded-control border border-border bg-surface-muted/60 px-3 py-2.5"
      >
        <Checkbox id="force-remove-image-checkbox" v-model="forceRemove" />
        <label for="force-remove-image-checkbox" class="cursor-pointer text-meta text-fg-muted">
          Force remove even if referenced or multi-tagged
        </label>
      </div>

      <ErrorBanner v-if="props.error" :error="props.error" />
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
