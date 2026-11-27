<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { Link2, Unlink } from 'lucide-vue-next';
import Badge from '@/components/ui/Badge.vue';
import Button from '@/components/ui/Button.vue';
import Dialog from '@/components/ui/Dialog.vue';
import ErrorBanner from '@/components/ui/ErrorBanner.vue';
import Select, { type SelectOption } from '@/components/ui/Select.vue';
import type { AppError, Container, DockerNetwork } from '@/types/ipc';
import { formatDateTime } from '@/utils/formatters';

const props = defineProps<{
  open: boolean;
  network: DockerNetwork | null;
  availableContainers: Container[];
  busy?: boolean;
  error?: AppError | null;
}>();

const emit = defineEmits<{
  'update:open': [value: boolean];
  connect: [containerId: string];
  disconnect: [containerId: string];
}>();

const selectedContainerId = ref('');

const attachableOptions = computed<SelectOption[]>(() => {
  const attachedIds = new Set((props.network?.containers ?? []).map((c) => c.containerId));
  return props.availableContainers
    .filter((c) => !attachedIds.has(c.id))
    .map((c) => ({
      value: c.id,
      label: c.name,
      description: `${c.state} · ${c.image}`,
    }));
});

watch(
  () => [props.open, props.network?.id, attachableOptions.value] as const,
  () => {
    const first = attachableOptions.value[0]?.value ?? '';
    if (!attachableOptions.value.some((o) => o.value === selectedContainerId.value)) {
      selectedContainerId.value = first;
    }
  },
  { immediate: true },
);

function handleConnect() {
  if (!selectedContainerId.value || props.busy) return;
  emit('connect', selectedContainerId.value);
}

const labelClass = 'text-3xs font-semibold uppercase tracking-widest text-fg-subtle';
</script>

<template>
  <Dialog
    :open="props.open"
    title="Network Details"
    :description="props.network ? `${props.network.name} · ${props.network.driver}` : undefined"
    class="max-w-2xl"
    @update:open="emit('update:open', $event)"
  >
    <div v-if="props.network" class="space-y-4 text-meta">
      <div class="flex flex-wrap items-center gap-2">
        <Badge variant="outline" class="font-mono">{{ props.network.driver }}</Badge>
        <Badge variant="outline" class="font-mono">{{ props.network.scope }}</Badge>
        <Badge v-if="props.network.isBuiltIn" variant="secondary">System</Badge>
        <Badge v-if="props.network.internal" variant="warning">Internal</Badge>
      </div>

      <dl class="grid grid-cols-2 gap-x-6 gap-y-3">
        <div>
          <dt :class="labelClass">Subnet</dt>
          <dd class="mt-1 font-mono text-2xs text-fg">{{ props.network.subnet || '—' }}</dd>
        </div>
        <div>
          <dt :class="labelClass">Gateway</dt>
          <dd class="mt-1 font-mono text-2xs text-fg">{{ props.network.gateway || '—' }}</dd>
        </div>
        <div>
          <dt :class="labelClass">Network ID</dt>
          <dd class="mt-1 break-all font-mono text-2xs text-fg-muted">{{ props.network.id }}</dd>
        </div>
        <div>
          <dt :class="labelClass">Created</dt>
          <dd class="mt-1 font-mono text-2xs text-fg-muted">
            {{ formatDateTime(props.network.createdAt) }}
          </dd>
        </div>
      </dl>

      <div class="space-y-2 border-t border-border pt-3">
        <span :class="labelClass">Connect Container</span>
        <div class="flex items-center gap-2">
          <div class="min-w-0 flex-1">
            <Select
              v-model="selectedContainerId"
              :options="attachableOptions"
              :disabled="attachableOptions.length === 0 || props.busy"
              :placeholder="
                attachableOptions.length === 0
                  ? 'All containers already attached'
                  : 'Select a container...'
              "
              aria-label="Select container to connect"
            />
          </div>
          <Button size="sm" :disabled="!selectedContainerId || props.busy" @click="handleConnect">
            <Link2 class="h-3.5 w-3.5" aria-hidden="true" />
            Connect
          </Button>
        </div>
      </div>

      <div class="space-y-2 border-t border-border pt-3">
        <span :class="labelClass">
          Connected Containers ({{ props.network.containers.length }})
        </span>
        <p
          v-if="props.network.containers.length === 0"
          class="py-4 text-center text-2xs text-fg-muted"
        >
          No containers attached to this network.
        </p>

        <div
          v-else
          tabindex="0"
          role="region"
          aria-label="Connected network containers"
          class="overflow-x-auto rounded-control border border-border dv-scroll"
        >
          <table class="w-full min-w-120 table-fixed border-collapse text-left">
            <colgroup>
              <col class="w-4/12" />
              <col class="w-3/12" />
              <col class="w-3/12" />
              <col class="w-28" />
            </colgroup>
            <thead>
              <tr class="border-b border-border bg-surface-muted/60">
                <th scope="col" :class="['px-3 py-2 font-semibold', labelClass]">Container</th>
                <th scope="col" :class="['px-3 py-2 font-semibold', labelClass]">IPv4</th>
                <th scope="col" :class="['px-3 py-2 font-semibold', labelClass]">MAC</th>
                <th scope="col" :class="['px-3 py-2 text-right font-semibold', labelClass]">
                  Action
                </th>
              </tr>
            </thead>
            <tbody class="divide-y divide-border/70">
              <tr v-for="ctr in props.network.containers" :key="ctr.containerId">
                <td class="px-3 py-2 truncate font-medium text-fg">{{ ctr.containerName }}</td>
                <td class="px-3 py-2 font-mono text-2xs text-fg-muted">
                  {{ ctr.ipv4Address || '—' }}
                </td>
                <td class="px-3 py-2 font-mono text-2xs text-fg-subtle">
                  {{ ctr.macAddress || '—' }}
                </td>
                <td class="px-3 py-2 text-right">
                  <Button
                    variant="ghost"
                    size="xs"
                    :disabled="props.busy"
                    :aria-label="`Disconnect ${ctr.containerName}`"
                    @click="emit('disconnect', ctr.containerId)"
                  >
                    <Unlink class="h-3 w-3" aria-hidden="true" />
                    Disconnect
                  </Button>
                </td>
              </tr>
            </tbody>
          </table>
        </div>
      </div>

      <ErrorBanner v-if="props.error" :error="props.error" />
    </div>

    <template #footer>
      <Button variant="outline" @click="emit('update:open', false)">Close</Button>
    </template>
  </Dialog>
</template>
