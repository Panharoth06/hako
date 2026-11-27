<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { Trash2 } from 'lucide-vue-next';
import Button from '@/components/ui/Button.vue';
import Checkbox from '@/components/ui/Checkbox.vue';
import Dialog from '@/components/ui/Dialog.vue';
import ErrorBanner from '@/components/ui/ErrorBanner.vue';
import type { AppError, DockerImage } from '@/types/ipc';
import { formatBytes } from '@/utils/formatters';

const props = defineProps<{
  open: boolean;
  images: DockerImage[];
  submitting?: boolean;
  error?: AppError | null;
}>();

const emit = defineEmits<{
  'update:open': [value: boolean];
  confirm: [allUnused: boolean];
}>();

const includeAllUnused = ref(false);

watch(
  () => props.open,
  (isOpen) => {
    if (isOpen) {
      includeAllUnused.value = false;
    }
  },
);

const targetImages = computed(() =>
  props.images.filter(
    (img) => img.containersCount === 0 && (includeAllUnused.value || img.dangling),
  ),
);

const targetCount = computed(() => targetImages.value.length);
const reclaimableBytes = computed(() =>
  targetImages.value.reduce((acc, img) => acc + img.sizeBytes, 0),
);
</script>

<template>
  <Dialog
    :open="props.open"
    title="Prune Images"
    description="Reclaim disk space by removing unreferenced image layers from this host."
    @update:open="emit('update:open', $event)"
  >
    <div class="space-y-4 text-body text-fg">
      <div
        class="flex items-center gap-2.5 rounded-control border border-border bg-surface-muted/60 px-3 py-2.5"
      >
        <Checkbox id="prune-all-unused-checkbox" v-model="includeAllUnused" />
        <label for="prune-all-unused-checkbox" class="cursor-pointer text-meta text-fg">
          Include all unused images, not only dangling
        </label>
      </div>

      <div
        class="grid grid-cols-2 gap-px overflow-hidden rounded-control border border-border bg-border"
      >
        <div class="bg-surface px-3 py-2.5">
          <span class="text-3xs font-semibold uppercase tracking-widest text-fg-subtle">
            Images to Remove
          </span>
          <p class="mt-1 font-mono text-section font-semibold text-fg tabular-nums">
            {{ targetCount }}
          </p>
        </div>
        <div class="bg-surface px-3 py-2.5">
          <span class="text-3xs font-semibold uppercase tracking-widest text-fg-subtle">
            Space Reclaimed
          </span>
          <p class="mt-1 font-mono text-section font-semibold text-warning tabular-nums">
            {{ formatBytes(reclaimableBytes) }}
          </p>
        </div>
      </div>

      <p v-if="targetCount === 0" class="text-meta text-fg-muted">
        {{
          includeAllUnused
            ? 'No unused images found on this host.'
            : 'No dangling layers found. Enable "Include all unused images" to remove unattached tagged images.'
        }}
      </p>

      <ErrorBanner v-if="props.error" :error="props.error" />
    </div>

    <template #footer>
      <Button variant="outline" @click="emit('update:open', false)">Cancel</Button>
      <Button
        variant="destructive"
        :disabled="targetCount === 0 || props.submitting"
        @click="emit('confirm', includeAllUnused)"
      >
        <Trash2 class="h-3.5 w-3.5" aria-hidden="true" />
        {{ props.submitting ? 'Pruning...' : `Prune (${targetCount})` }}
      </Button>
    </template>
  </Dialog>
</template>
