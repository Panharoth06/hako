<script setup lang="ts">
import { computed, onUnmounted, ref } from 'vue';
import { Check, Copy, KeyRound, Loader2, Plug, Power, Terminal, Trash2 } from 'lucide-vue-next';
import Badge from '@/components/ui/Badge.vue';
import Button from '@/components/ui/Button.vue';
import ErrorBanner from '@/components/ui/ErrorBanner.vue';
import InfoDisclosure from '@/components/ui/InfoDisclosure.vue';
import StatusDot, { type StatusTone } from '@/components/ui/StatusDot.vue';
import { cn } from '@/lib/utils';
import { formatBytes, formatCpuPercent, formatUptime } from '@/utils/formatters';
import { useConnectionStore } from '@/stores/connection';
import { useServerStore } from '@/stores/server';
import type { Server, ServerInfo } from '@/types/ipc';

const props = defineProps<{
  server: Server;
  info?: ServerInfo;
  selected?: boolean;
}>();

const emit = defineEmits<{
  select: [serverId: string];
  connect: [serverId: string];
  disconnect: [serverId: string];
  remove: [server: Server];
}>();

const connectionStore = useConnectionStore();
const serverStore = useServerStore();

const meta = computed(() => connectionStore.getDisplayMeta(props.server.id));
const error = computed(() => connectionStore.getError(props.server.id));
const isConnected = computed(() => connectionStore.isConnected(props.server.id));
const agentMetrics = computed(() => {
  const frame = serverStore.latestHostMetricsByServer[props.server.id];
  if (frame?.agentRssBytes !== undefined) {
    return {
      rssBytes: frame.agentRssBytes,
      cpuPercent: frame.agentCpuPercent ?? 0,
      memoryLimitBytes: frame.agentMemoryLimitBytes ?? 36 * 1024 * 1024,
      goroutines: frame.agentGoroutines ?? 0,
    };
  }
  return connectionStore.healthByServer[props.server.id]?.agentMetrics ?? null;
});
const isConnecting = computed(
  () =>
    meta.value.state === 'CONNECTING' ||
    meta.value.state === 'AUTHENTICATING' ||
    meta.value.state === 'RECONNECTING',
);

const statusTone = computed<StatusTone>(() => {
  switch (meta.value.severity) {
    case 'success':
      return 'success';
    case 'warning':
      return 'warning';
    case 'danger':
      return 'danger';
    default:
      return 'neutral';
  }
});

const statusTextClass = computed(() => {
  switch (meta.value.severity) {
    case 'warning':
      return 'text-warning';
    case 'danger':
      return 'text-danger';
    default:
      return 'text-fg-muted';
  }
});

const copiedFix = ref(false);
let copyResetTimer: ReturnType<typeof setTimeout> | null = null;

const diagnosticFixCommand = computed(() => {
  if (meta.value.state === 'DOCKER_UNAVAILABLE') {
    return 'sudo usermod -aG docker $USER && newgrp docker';
  }
  if (meta.value.state === 'AGENT_UNAVAILABLE') {
    return props.server.transportMode === 'mtls'
      ? 'systemctl status hako-agent'
      : `ssh ${props.server.sshUser ? `${props.server.sshUser}@` : ''}${props.server.host} -p ${props.server.port}`;
  }
  return '';
});

async function copyFixCommand() {
  if (!diagnosticFixCommand.value) return;
  try {
    await navigator.clipboard?.writeText(diagnosticFixCommand.value);
    copiedFix.value = true;
    if (copyResetTimer) clearTimeout(copyResetTimer);
    copyResetTimer = setTimeout(() => {
      copiedFix.value = false;
    }, 1800);
  } catch {
    // Ignore clipboard access errors
  }
}

onUnmounted(() => {
  if (copyResetTimer) {
    clearTimeout(copyResetTimer);
    copyResetTimer = null;
  }
});
</script>

<template>
  <article
    :class="
      cn(
        'overflow-hidden rounded-card border bg-surface transition-colors',
        props.selected
          ? 'border-accent/60 bg-accent-soft/20'
          : 'border-border hover:border-border-strong',
      )
    "
  >
    <div class="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
      <div class="flex min-w-0 items-center gap-3">
        <div
          class="flex h-8 w-8 shrink-0 items-center justify-center rounded-control bg-surface-muted text-fg-subtle"
        >
          <Terminal
            v-if="props.server.transportMode === 'ssh'"
            class="h-3.5 w-3.5"
            aria-hidden="true"
          />
          <KeyRound v-else class="h-3.5 w-3.5" aria-hidden="true" />
        </div>

        <div class="min-w-0">
          <div class="flex flex-wrap items-center gap-2">
            <button
              type="button"
              class="max-w-full truncate text-left text-body font-semibold text-fg transition-colors hover:text-accent cursor-pointer"
              @click="emit('select', props.server.id)"
            >
              {{ props.server.name }}
            </button>

            <Badge variant="outline" class="font-mono uppercase">
              {{ props.server.transportMode }}
            </Badge>

            <StatusDot
              :tone="statusTone"
              :pulse="isConnecting"
              :class="['text-2xs', statusTextClass]"
            >
              {{ isConnecting ? `${meta.label}...` : meta.label }}
            </StatusDot>
          </div>

          <p class="mt-0.5 truncate font-mono text-2xs text-fg-subtle">
            <span v-if="props.server.sshUser">{{ props.server.sshUser }}@</span>
            <span>{{ props.server.host }}:{{ props.server.port }}</span>
            <span v-if="props.server.sshHostAlias" class="ml-2">
              alias: {{ props.server.sshHostAlias }}
            </span>
          </p>
        </div>
      </div>

      <div class="flex items-center gap-2">
        <Button
          v-if="isConnected"
          variant="outline"
          size="sm"
          @click="emit('disconnect', props.server.id)"
        >
          <Power class="h-3.5 w-3.5" aria-hidden="true" />
          Disconnect
        </Button>
        <Button v-else size="sm" :disabled="isConnecting" @click="emit('connect', props.server.id)">
          <Loader2 v-if="isConnecting" class="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
          <Plug v-else class="h-3.5 w-3.5" aria-hidden="true" />
          {{ isConnecting ? 'Connecting...' : 'Connect' }}
        </Button>

        <Button
          variant="ghost"
          size="icon-sm"
          :aria-label="`Remove server ${props.server.name}`"
          class="text-fg-subtle hover:text-danger"
          @click="emit('remove', props.server)"
        >
          <Trash2 class="h-4 w-4" aria-hidden="true" />
        </Button>
      </div>
    </div>

    <div
      v-if="props.info"
      class="grid grid-cols-2 gap-x-6 gap-y-2 border-t border-border/70 px-4 py-2.5 sm:grid-cols-5"
    >
      <div>
        <span class="text-3xs font-semibold uppercase tracking-widest text-fg-subtle">OS</span>
        <p class="mt-0.5 truncate text-2xs font-medium text-fg">{{ props.info.osName }}</p>
      </div>
      <div>
        <span class="text-3xs font-semibold uppercase tracking-widest text-fg-subtle">
          Architecture
        </span>
        <p class="mt-0.5 font-mono text-2xs text-fg">{{ props.info.architecture }}</p>
      </div>
      <div>
        <span class="text-3xs font-semibold uppercase tracking-widest text-fg-subtle">
          Docker / Agent
        </span>
        <p class="mt-0.5 font-mono text-2xs text-fg">
          {{ props.info.dockerVersion }} / {{ props.info.agentVersion }}
        </p>
      </div>
      <div>
        <span class="text-3xs font-semibold uppercase tracking-widest text-fg-subtle">Uptime</span>
        <p class="mt-0.5 font-mono text-2xs text-fg">
          {{ formatUptime(props.info.uptimeSeconds) }}
        </p>
      </div>
      <div>
        <div class="flex items-center gap-1">
          <span class="text-3xs font-semibold uppercase tracking-widest text-fg-subtle">
            Agent Usage
          </span>
          <InfoDisclosure
            label="About agent resource budget"
            short-text="hako-agent enforces a 36 MiB Go soft memory limit under a 50 MiB RSS ceiling."
          />
        </div>
        <p class="mt-0.5 font-mono text-2xs text-fg tabular-nums">
          <template v-if="agentMetrics">
            {{ formatBytes(agentMetrics.rssBytes) }} / 50 MiB ·
            {{ formatCpuPercent(agentMetrics.cpuPercent) }}
          </template>
          <span v-else class="text-fg-subtle">—</span>
        </p>
      </div>
    </div>

    <div
      v-if="meta.state === 'AGENT_UNAVAILABLE' || meta.state === 'DOCKER_UNAVAILABLE'"
      class="mx-4 mb-3 flex flex-col gap-2 rounded-control border px-3 py-2 text-2xs"
      :class="
        meta.state === 'AGENT_UNAVAILABLE'
          ? 'border-danger-border bg-danger-soft text-danger'
          : 'border-warning-border bg-warning-soft text-warning'
      "
    >
      <div class="flex flex-col gap-1 sm:flex-row sm:items-center sm:gap-3">
        <span class="font-semibold">
          {{
            meta.state === 'AGENT_UNAVAILABLE'
              ? 'Agent unreachable'
              : 'Agent online · Docker daemon unreachable'
          }}
        </span>
        <span class="text-fg-muted">
          {{
            meta.state === 'AGENT_UNAVAILABLE'
              ? 'Check SSH reachability or the systemd service on :9443.'
              : 'Verify /var/run/docker.sock permissions and Docker Engine status.'
          }}
        </span>
      </div>

      <div
        v-if="diagnosticFixCommand"
        class="flex items-center justify-between gap-2 rounded-badge border border-border bg-surface px-2.5 py-1 text-fg"
      >
        <code class="truncate font-mono text-2xs">{{ diagnosticFixCommand }}</code>
        <button
          type="button"
          class="inline-flex shrink-0 items-center gap-1 rounded-badge px-1.5 py-0.5 text-3xs font-medium text-fg-muted transition-colors hover:bg-surface-muted hover:text-fg cursor-pointer"
          :aria-label="`Copy fix command for ${props.server.name}`"
          @click="copyFixCommand"
        >
          <Check v-if="copiedFix" class="h-3 w-3 text-success" aria-hidden="true" />
          <Copy v-else class="h-3 w-3" aria-hidden="true" />
          <span>{{ copiedFix ? 'Copied' : 'Copy' }}</span>
        </button>
      </div>
    </div>

    <ErrorBanner
      v-if="error"
      :error="error"
      class="mx-4 mb-3"
      @retry="emit('connect', props.server.id)"
    />
  </article>
</template>
