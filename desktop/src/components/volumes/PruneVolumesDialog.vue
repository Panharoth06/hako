<script setup lang="ts">
import { computed } from 'vue';
import { AlertTriangle, Trash2 } from 'lucide-vue-next';
import Button from '@/components/ui/Button.vue';
import Dialog from '@/components/ui/Dialog.vue';
import ErrorBanner from '@/components/ui/ErrorBanner.vue';
import type { AppError, DockerVolume } from '@/types/ipc';
import { formatBytes } from '@/utils/formatters';

const props = defineProps<{
  open: boolean;
  unusedVolumes: DockerVolume[];
  submitting?: boolean;
  error?: AppError | null;
}>();

const emit = defineEmits<{
  'update:open': [value: boolean];
  confirm: [];
}>();

const totalKnownBytes = computed(() =>
  props.unusedVolumes.reduce((acc, v) => acc + (v.sizeBytes ?? 0), 0),
);
</script>

<template>
  <Dialog
    :open="props.open"
    title="Prune Unused Volumes"
    description="Permanently remove all unattached volumes from this host."
    @update:open="emit('update:open', $event)"
  >
    <div class="space-y-4 text-body text-fg">
      <div
        role="alert"
        class="flex items-start gap-2.5 rounded-control border border-danger-border bg-danger-soft px-3 py-2.5 text-meta text-danger"
      >
        <AlertTriangle class="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
        <p class="text-fg">
          This permanently deletes all unattached volumes listed below ({{
            formatBytes(totalKnownBytes)
          }}
          known). Attached volumes are untouched.
        </p>
      </div>

      <div class="space-y-1.5">
        <span class="text-3xs font-semibold uppercase tracking-widest text-fg-subtle">
          Volumes to Delete ({{ props.unusedVolumes.length }})
        </span>
        <p v-if="props.unusedVolumes.length === 0" class="text-meta text-fg-muted">
          No unused volumes on this host.
        </p>
        <ul
          v-else
          class="max-h-44 divide-y divide-border overflow-y-auto dv-scroll rounded-control border border-border bg-surface-muted/40"
          role="list"
        >
          <li
            v-for="vol in props.unusedVolumes"
            :key="vol.name"
            class="flex items-center justify-between gap-2 px-3 py-2 font-mono text-2xs"
          >
            <span class="truncate text-fg">{{ vol.name }}</span>
            <span v-if="vol.sizeBytes !== undefined" class="shrink-0 text-fg-subtle tabular-nums">
              {{ formatBytes(vol.sizeBytes) }}
            </span>
          </li>
        </ul>
      </div>

      <ErrorBanner v-if="props.error" :error="props.error" />
    </div>

    <template #footer>
      <Button variant="outline" @click="emit('update:open', false)">Cancel</Button>
      <Button
        variant="destructive"
        :disabled="props.unusedVolumes.length === 0 || props.submitting"
        @click="emit('confirm')"
      >
        <Trash2 class="h-3.5 w-3.5" aria-hidden="true" />
        {{ props.submitting ? 'Pruning...' : `Prune (${props.unusedVolumes.length})` }}
      </Button>
    </template>
  </Dialog>
</template>
