<script setup lang="ts">
import { computed } from 'vue';
import Badge from '@/components/ui/Badge.vue';
import StatusDot, { type StatusTone } from '@/components/ui/StatusDot.vue';
import type { ContainerDetails } from '@/types/ipc';
import { formatDateTime } from '@/utils/formatters';

const props = defineProps<{
  details: ContainerDetails;
}>();

const stateTone = computed<StatusTone>(() => {
  switch (props.details.state) {
    case 'running':
      return 'success';
    case 'paused':
    case 'restarting':
      return 'warning';
    case 'dead':
      return 'danger';
    default:
      return 'neutral';
  }
});

const labelClass = 'text-3xs font-semibold uppercase tracking-widest text-fg-subtle';
</script>

<template>
  <div class="grid grid-cols-1 items-start gap-4 lg:grid-cols-2">
    <section class="space-y-4 rounded-card border border-border bg-surface p-4">
      <h2 class="text-section font-semibold text-fg">Runtime Summary</h2>
      <dl class="grid grid-cols-2 gap-x-6 gap-y-4">
        <div>
          <dt :class="labelClass">State</dt>
          <dd class="mt-1">
            <StatusDot :tone="stateTone" class="text-2xs text-fg-muted">
              {{ props.details.state }}
            </StatusDot>
          </dd>
        </div>
        <div>
          <dt :class="labelClass">Status</dt>
          <dd class="mt-1 text-2xs font-medium text-fg">{{ props.details.status }}</dd>
        </div>
        <div class="col-span-2">
          <dt :class="labelClass">Container ID</dt>
          <dd class="mt-1 break-all font-mono text-2xs text-fg">{{ props.details.id }}</dd>
        </div>
        <div class="col-span-2">
          <dt :class="labelClass">Image</dt>
          <dd class="mt-1 break-all font-mono text-2xs text-fg">{{ props.details.image }}</dd>
        </div>
        <div>
          <dt :class="labelClass">Created</dt>
          <dd class="mt-1 font-mono text-2xs text-fg">
            {{ formatDateTime(props.details.createdAt) }}
          </dd>
        </div>
        <div>
          <dt :class="labelClass">Restart Policy</dt>
          <dd class="mt-1 font-mono text-2xs text-fg">{{ props.details.restartPolicy || 'no' }}</dd>
        </div>
      </dl>
    </section>

    <section class="space-y-4 rounded-card border border-border bg-surface p-4">
      <h2 class="text-section font-semibold text-fg">Ports & Execution</h2>
      <div class="space-y-4">
        <div>
          <span :class="labelClass">Exposed Ports</span>
          <div v-if="props.details.ports.length === 0" class="mt-1 text-2xs text-fg-muted">
            No published ports.
          </div>
          <ul v-else class="mt-1.5 flex flex-wrap gap-1.5" role="list">
            <li v-for="(port, idx) in props.details.ports" :key="idx">
              <Badge variant="outline" class="font-mono">
                {{ port.publicPort ? `${port.ip || '0.0.0.0'}:${port.publicPort} -> ` : ''
                }}{{ port.privatePort }}/{{ port.protocol }}
              </Badge>
            </li>
          </ul>
        </div>

        <div>
          <span :class="labelClass">Entrypoint</span>
          <p class="mt-1 rounded-control bg-surface-muted px-2.5 py-1.5 font-mono text-2xs text-fg">
            {{ props.details.entrypoint.join(' ') || '—' }}
          </p>
        </div>

        <div>
          <span :class="labelClass">Command</span>
          <p class="mt-1 rounded-control bg-surface-muted px-2.5 py-1.5 font-mono text-2xs text-fg">
            {{ props.details.command.join(' ') || '—' }}
          </p>
        </div>

        <div>
          <span :class="labelClass">Working Directory</span>
          <p class="mt-1 font-mono text-2xs text-fg">{{ props.details.workingDir || '/' }}</p>
        </div>
      </div>
    </section>
  </div>
</template>
