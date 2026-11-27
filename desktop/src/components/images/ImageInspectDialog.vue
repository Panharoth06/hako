<script setup lang="ts">
import Badge from '@/components/ui/Badge.vue';
import Button from '@/components/ui/Button.vue';
import Dialog from '@/components/ui/Dialog.vue';
import type { DockerImage } from '@/types/ipc';
import { formatBytes, formatDateTime } from '@/utils/formatters';

const props = defineProps<{
  open: boolean;
  image: DockerImage | null;
}>();

const emit = defineEmits<{
  'update:open': [value: boolean];
}>();

const labelClass = 'text-3xs font-semibold uppercase tracking-widest text-fg-subtle';
</script>

<template>
  <Dialog
    :open="props.open"
    title="Image Details"
    :description="props.image?.repoTags[0] || '<none>:<none>'"
    class="max-w-xl"
    @update:open="emit('update:open', $event)"
  >
    <div v-if="props.image" class="space-y-4 text-meta">
      <dl class="grid grid-cols-2 gap-x-6 gap-y-3">
        <div class="col-span-2">
          <dt :class="labelClass">Image ID</dt>
          <dd class="mt-1 break-all font-mono text-2xs text-fg">{{ props.image.id }}</dd>
        </div>
        <div>
          <dt :class="labelClass">Size</dt>
          <dd class="mt-1 font-mono text-2xs text-fg">{{ formatBytes(props.image.sizeBytes) }}</dd>
        </div>
        <div>
          <dt :class="labelClass">Created</dt>
          <dd class="mt-1 font-mono text-2xs text-fg">
            {{ formatDateTime(props.image.createdAt) }}
          </dd>
        </div>
        <div>
          <dt :class="labelClass">Platform</dt>
          <dd class="mt-1 font-mono text-2xs text-fg">
            {{ [props.image.os, props.image.architecture].filter(Boolean).join('/') || 'linux' }}
          </dd>
        </div>
        <div>
          <dt :class="labelClass">Containers</dt>
          <dd class="mt-1 font-mono text-2xs text-fg">{{ props.image.containersCount }}</dd>
        </div>
      </dl>

      <div class="space-y-1.5 border-t border-border pt-3">
        <span :class="labelClass">Repository Tags</span>
        <div v-if="props.image.repoTags.length === 0" class="text-2xs text-fg-muted">
          No tags (dangling layer)
        </div>
        <div v-else class="flex flex-wrap gap-1.5">
          <Badge v-for="t in props.image.repoTags" :key="t" variant="outline" class="font-mono">
            {{ t }}
          </Badge>
        </div>
      </div>

      <div v-if="props.image.repoDigests.length > 0" class="space-y-1.5">
        <span :class="labelClass">Digests</span>
        <ul class="space-y-1" role="list">
          <li
            v-for="digest in props.image.repoDigests"
            :key="digest"
            class="break-all font-mono text-2xs text-fg-muted"
          >
            {{ digest }}
          </li>
        </ul>
      </div>

      <div v-if="props.image.containerNames.length > 0" class="space-y-1.5">
        <span :class="labelClass">Referenced By Containers</span>
        <div class="flex flex-wrap gap-1.5">
          <Badge v-for="name in props.image.containerNames" :key="name" variant="success">
            {{ name }}
          </Badge>
        </div>
      </div>

      <div v-if="Object.keys(props.image.labels).length > 0" class="space-y-1.5">
        <span :class="labelClass">Labels</span>
        <ul
          class="space-y-1 rounded-control border border-border bg-surface-muted/50 p-2.5"
          role="list"
        >
          <li
            v-for="(val, key) in props.image.labels"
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
