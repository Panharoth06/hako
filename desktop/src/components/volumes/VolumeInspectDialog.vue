<script setup lang="ts">
import Badge from '@/components/ui/Badge.vue';
import Button from '@/components/ui/Button.vue';
import Dialog from '@/components/ui/Dialog.vue';
import type { DockerVolume } from '@/types/ipc';
import { formatBytes, formatDateTime } from '@/utils/formatters';

const props = defineProps<{
  open: boolean;
  volume: DockerVolume | null;
}>();

const emit = defineEmits<{
  'update:open': [value: boolean];
}>();

const labelClass = 'text-3xs font-semibold uppercase tracking-widest text-fg-subtle';
</script>

<template>
  <Dialog
    :open="props.open"
    title="Volume Details"
    :description="props.volume?.name"
    class="max-w-xl"
    @update:open="emit('update:open', $event)"
  >
    <div v-if="props.volume" class="space-y-4 text-meta">
      <dl class="grid grid-cols-2 gap-x-6 gap-y-3">
        <div>
          <dt :class="labelClass">Driver</dt>
          <dd class="mt-1 font-mono text-2xs text-fg">{{ props.volume.driver }}</dd>
        </div>
        <div>
          <dt :class="labelClass">Scope</dt>
          <dd class="mt-1 font-mono text-2xs text-fg">{{ props.volume.scope }}</dd>
        </div>
        <div>
          <dt :class="labelClass">Created</dt>
          <dd class="mt-1 font-mono text-2xs text-fg">
            {{ formatDateTime(props.volume.createdAt) }}
          </dd>
        </div>
        <div>
          <dt :class="labelClass">Estimated Size</dt>
          <dd class="mt-1 font-mono text-2xs text-fg">
            {{ props.volume.sizeBytes !== undefined ? formatBytes(props.volume.sizeBytes) : '—' }}
          </dd>
        </div>
        <div class="col-span-2">
          <dt :class="labelClass">Mountpoint</dt>
          <dd
            class="mt-1 break-all rounded-control bg-surface-muted px-2.5 py-1.5 font-mono text-2xs text-fg"
          >
            {{ props.volume.mountpoint }}
          </dd>
        </div>
      </dl>

      <div class="space-y-1.5 border-t border-border pt-3">
        <span :class="labelClass">Attached Containers</span>
        <p v-if="props.volume.inUseBy.length === 0" class="text-2xs text-fg-muted">
          No containers currently mount this volume.
        </p>
        <ul v-else class="space-y-1.5" role="list">
          <li
            v-for="ref in props.volume.inUseBy"
            :key="ref.id"
            class="flex items-center justify-between gap-2 rounded-control border border-border bg-surface-muted/50 px-3 py-2 text-2xs"
          >
            <div class="min-w-0">
              <span class="font-medium text-fg">{{ ref.name }}</span>
              <span class="ml-2 font-mono text-fg-muted">{{ ref.destination }}</span>
            </div>
            <Badge :variant="ref.rw ? 'info' : 'secondary'">
              {{ ref.rw ? 'rw' : 'ro' }}
            </Badge>
          </li>
        </ul>
      </div>

      <div v-if="Object.keys(props.volume.labels).length > 0" class="space-y-1.5">
        <span :class="labelClass">Labels</span>
        <ul
          class="space-y-1 rounded-control border border-border bg-surface-muted/50 p-2.5"
          role="list"
        >
          <li
            v-for="(val, key) in props.volume.labels"
            :key="key"
            class="break-all font-mono text-2xs text-fg-muted"
          >
            <span class="text-fg">{{ key }}</span>={{ val }}
          </li>
        </ul>
      </div>
    </div>

    <template #footer>
      <Button variant="outline" @click="emit('update:open', false)">Close</Button>
    </template>
  </Dialog>
</template>
