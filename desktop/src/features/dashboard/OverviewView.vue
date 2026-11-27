<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, shallowRef, watch } from 'vue';
import { useRouter } from 'vue-router';
import {
  Activity,
  ArrowUpRight,
  HardDrive,
  Loader2,
  Plug,
  Server as ServerIcon,
} from 'lucide-vue-next';
import MetricSummaryCard from '@/components/dashboard/MetricSummaryCard.vue';
import Badge from '@/components/ui/Badge.vue';
import Button from '@/components/ui/Button.vue';
import EmptyState from '@/components/ui/EmptyState.vue';
import PageHeader from '@/components/ui/PageHeader.vue';
import Skeleton from '@/components/ui/Skeleton.vue';
import StatusDot, { type StatusTone } from '@/components/ui/StatusDot.vue';
import { useServers } from '@/composables/useServers';
import { IpcChannel } from '@/services/tauri/channel';
import { getIpcClient } from '@/services/tauri/client';
import { useConnectionStore } from '@/stores/connection';
import { useServerStore } from '@/stores/server';
import type { Container, DockerEvent } from '@/types/ipc';
import { formatBytes, formatCpuPercent, formatTimeShort } from '@/utils/formatters';

const router = useRouter();
const serverStore = useServerStore();
const connectionStore = useConnectionStore();
const { loadServers, connectServer } = useServers();

const loadingData = ref(true);
const containersByServer = shallowRef<Record<string, Container[]>>({});
const recentEvents = shallowRef<DockerEvent[]>([]);
const eventSessions: Array<{ sessionId: string; channel: IpcChannel<DockerEvent> }> = [];
let isUnmounted = false;
let streamGen = 0;

const totalServers = computed(() => serverStore.servers.length);
const connectedServers = computed(() =>
  serverStore.servers.filter((s) => connectionStore.isConnected(s.id)),
);
const disconnectedServersCount = computed(() => totalServers.value - connectedServers.value.length);

const excludedNote = computed(() => {
  if (disconnectedServersCount.value <= 0) return undefined;
  return `${disconnectedServersCount.value} unavailable excluded`;
});

const allConnectedContainers = computed(() =>
  connectedServers.value.flatMap((s) => containersByServer.value[s.id] ?? []),
);

const runningContainersCount = computed(
  () => allConnectedContainers.value.filter((c) => c.state === 'running').length,
);

const stoppedContainersCount = computed(
  () => allConnectedContainers.value.filter((c) => c.state !== 'running').length,
);

const totalContainerCount = computed(() => allConnectedContainers.value.length);

const aggregateCpuPercent = computed(() => {
  if (connectedServers.value.length === 0) return '0.0%';
  const totalCpu = allConnectedContainers.value.reduce((acc, c) => acc + c.cpuPercent, 0);
  return formatCpuPercent(totalCpu);
});

const aggregateCpuValue = computed(() =>
  allConnectedContainers.value.reduce((acc, c) => acc + c.cpuPercent, 0),
);

const totalHostCpuCores = computed(() =>
  connectedServers.value.reduce(
    (acc, s) => acc + (serverStore.metadataByServer[s.id]?.cpuCores ?? 0),
    0,
  ),
);

const aggregateCpuBarPercent = computed(() => {
  if (totalHostCpuCores.value <= 0) {
    return Math.min(100, aggregateCpuValue.value);
  }
  return Math.min(100, (aggregateCpuValue.value / (totalHostCpuCores.value * 100)) * 100);
});

const aggregateCpuSubtitle = computed(() =>
  totalHostCpuCores.value > 0
    ? `Across ${totalHostCpuCores.value} host cores`
    : 'Across reachable hosts',
);

const memoryUsedBytes = computed(() =>
  allConnectedContainers.value.reduce((acc, c) => acc + c.memoryUsedBytes, 0),
);

const totalHostMemoryBytes = computed(() =>
  connectedServers.value.reduce(
    (acc, s) => acc + (serverStore.metadataByServer[s.id]?.memoryTotalBytes ?? 0),
    0,
  ),
);

const aggregateMemoryPercent = computed(() =>
  totalHostMemoryBytes.value > 0 ? (memoryUsedBytes.value / totalHostMemoryBytes.value) * 100 : 0,
);

const serversBarPercent = computed(() =>
  totalServers.value > 0 ? (connectedServers.value.length / totalServers.value) * 100 : 0,
);

const containersBarPercent = computed(() =>
  totalContainerCount.value > 0
    ? (runningContainersCount.value / totalContainerCount.value) * 100
    : 0,
);

const sampledHostDiskEntries = computed(() =>
  connectedServers.value
    .map((srv) => {
      const frame = serverStore.latestHostMetricsByServer[srv.id];
      if (!frame || frame.diskTotalBytes <= 0) return null;
      const percent = Math.min(
        100,
        Number(((frame.diskUsedBytes / frame.diskTotalBytes) * 100).toFixed(1)),
      );
      return {
        serverId: srv.id,
        serverName: srv.name,
        usedBytes: frame.diskUsedBytes,
        totalBytes: frame.diskTotalBytes,
        percent,
      };
    })
    .filter((item): item is NonNullable<typeof item> => item !== null)
    .sort((a, b) => b.percent - a.percent),
);

function diskPercentForServer(serverId: string): number | null {
  const frame = serverStore.latestHostMetricsByServer[serverId];
  if (!frame || frame.diskTotalBytes <= 0) return null;
  return Math.min(100, Number(((frame.diskUsedBytes / frame.diskTotalBytes) * 100).toFixed(1)));
}

function diskToneClass(percent: number): string {
  if (percent >= 90) return 'text-danger';
  if (percent >= 75) return 'text-warning';
  return 'text-fg-muted';
}

function diskBarToneClass(percent: number): string {
  if (percent >= 90) return 'bg-danger';
  if (percent >= 75) return 'bg-warning';
  return 'bg-accent';
}

function toneForServer(serverId: string): StatusTone {
  switch (connectionStore.getDisplayMeta(serverId).severity) {
    case 'success':
      return 'success';
    case 'warning':
      return 'warning';
    case 'danger':
      return 'danger';
    default:
      return 'neutral';
  }
}

function pulseForServer(serverId: string): boolean {
  const state = connectionStore.getDisplayMeta(serverId).state;
  return state === 'CONNECTING' || state === 'AUTHENTICATING' || state === 'RECONNECTING';
}

function isServerDisconnected(serverId: string): boolean {
  return connectionStore.getState(serverId) === 'DISCONNECTED';
}

function openServerContainers(serverId: string) {
  serverStore.selectServer(serverId);
  void router.push('/containers');
}

function openServerMonitoring(serverId: string) {
  serverStore.selectServer(serverId);
  void router.push('/monitoring');
}

function openEventLogs(evt: DockerEvent) {
  serverStore.selectServer(evt.serverId);
  if (evt.type === 'container' && evt.actorId) {
    void router.push(
      `/containers/${encodeURIComponent(evt.serverId)}/${encodeURIComponent(evt.actorId)}?tab=logs`,
    );
    return;
  }
  void router.push('/containers');
}

async function handleInlineConnect(serverId: string) {
  await connectServer(serverId);
}

async function refreshOverviewData() {
  loadingData.value = true;
  try {
    if (serverStore.servers.length === 0) {
      await loadServers();
    }
    const client = getIpcClient();
    const nextContainers: Record<string, Container[]> = {};
    await Promise.all(
      connectedServers.value.map(async (srv) => {
        try {
          nextContainers[srv.id] = await client.containerList(srv.id);
        } catch {
          nextContainers[srv.id] = [];
        }
      }),
    );
    containersByServer.value = nextContainers;
  } finally {
    loadingData.value = false;
  }
}

async function stopEventStreams() {
  const client = getIpcClient();
  const sessions = [...eventSessions];
  eventSessions.length = 0;
  await Promise.all(
    sessions.map(async ({ sessionId, channel }) => {
      channel.close();
      try {
        await client.dockerEventsStop(sessionId);
      } catch {
        // Ignore cleanup failures
      }
    }),
  );
}

async function startEventStreams() {
  const gen = ++streamGen;
  await stopEventStreams();
  if (isUnmounted || gen !== streamGen) return;
  const client = getIpcClient();
  for (const srv of connectedServers.value) {
    if (isUnmounted || gen !== streamGen) return;
    const channel = new IpcChannel<DockerEvent>();
    channel.onmessage = (evt) => {
      recentEvents.value = [evt, ...recentEvents.value].slice(0, 20);
    };
    try {
      const sessionId = await client.dockerEventsStart(srv.id, channel);
      if (isUnmounted || gen !== streamGen || channel.isClosed) {
        channel.close();
        try {
          await client.dockerEventsStop(sessionId);
        } catch {
          // Ignore cleanup failures
        }
        return;
      }
      eventSessions.push({ sessionId, channel });
    } catch {
      channel.close();
    }
  }
}

onMounted(async () => {
  await refreshOverviewData();
  if (!isUnmounted) {
    await startEventStreams();
  }
});

watch(
  () => connectionStore.connectedServerIds.join(','),
  async () => {
    await refreshOverviewData();
    if (!isUnmounted) {
      await startEventStreams();
    }
  },
);

onUnmounted(() => {
  isUnmounted = true;
  streamGen += 1;
  void stopEventStreams();
});
</script>

<template>
  <div class="space-y-6">
    <PageHeader
      title="Overview"
      description="Fleet health, container counts, and live Docker lifecycle events."
    >
      <template #actions>
        <Button variant="outline" size="sm" @click="router.push('/servers')">
          <ServerIcon class="h-3.5 w-3.5" aria-hidden="true" />
          Manage Servers
        </Button>
      </template>
    </PageHeader>

    <section
      aria-label="Fleet summary"
      class="grid grid-cols-1 gap-px overflow-hidden rounded-card border border-border bg-border sm:grid-cols-2 xl:grid-cols-4"
    >
      <MetricSummaryCard
        class="bg-surface"
        title="Servers"
        :value="`${connectedServers.length} / ${totalServers}`"
        :subtitle="`${disconnectedServersCount} disconnected`"
        :bar-percent="serversBarPercent"
        bar-tone="success"
        :loading="loadingData"
      />
      <MetricSummaryCard
        class="bg-surface"
        title="Containers"
        :value="`${runningContainersCount} running`"
        :subtitle="`${stoppedContainersCount} stopped or paused`"
        :excluded-note="excludedNote"
        :bar-percent="containersBarPercent"
        bar-tone="success"
        :loading="loadingData"
      />
      <MetricSummaryCard
        class="bg-surface"
        title="Aggregate CPU"
        :value="aggregateCpuPercent"
        :subtitle="aggregateCpuSubtitle"
        :excluded-note="excludedNote"
        info-text="Sum of active container CPU percentages normalized against total connected host CPU cores."
        :bar-percent="aggregateCpuBarPercent"
        :loading="loadingData"
      />
      <MetricSummaryCard
        class="bg-surface"
        title="Container Memory"
        :value="formatBytes(memoryUsedBytes)"
        :value-detail="
          totalHostMemoryBytes > 0 ? `/ ${formatBytes(totalHostMemoryBytes)}` : undefined
        "
        subtitle="Active workload footprint"
        :excluded-note="excludedNote"
        :bar-percent="aggregateMemoryPercent"
        :loading="loadingData"
      />
    </section>

    <section
      v-if="!loadingData && connectedServers.length > 0"
      aria-label="Host disk pressure"
      class="rounded-card border border-border bg-surface px-4 py-3"
    >
      <div class="flex flex-wrap items-center justify-between gap-3">
        <div class="flex items-center gap-2">
          <HardDrive class="h-4 w-4 shrink-0 text-fg-subtle" aria-hidden="true" />
          <span class="text-meta font-semibold text-fg">Host Disk Pressure</span>
        </div>

        <Button
          v-if="sampledHostDiskEntries.length === 0"
          variant="outline"
          size="xs"
          @click="openServerMonitoring(connectedServers[0]!.id)"
        >
          Sample in Monitoring
          <ArrowUpRight class="h-3 w-3" aria-hidden="true" />
        </Button>
      </div>

      <p v-if="sampledHostDiskEntries.length === 0" class="mt-1.5 text-2xs text-fg-muted">
        Open Monitoring for a connected host to sample root filesystem capacity without background
        polling.
      </p>

      <div v-else class="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
        <button
          v-for="entry in sampledHostDiskEntries"
          :key="entry.serverId"
          type="button"
          class="flex flex-col gap-1.5 rounded-control border border-border bg-surface-muted/40 px-3 py-2 text-left transition-colors hover:border-border-strong hover:bg-surface-muted cursor-pointer"
          @click="openServerMonitoring(entry.serverId)"
        >
          <div class="flex items-center justify-between gap-2">
            <span class="truncate text-meta font-medium text-fg">{{ entry.serverName }}</span>
            <span
              :class="[
                'font-mono text-2xs font-semibold tabular-nums',
                diskToneClass(entry.percent),
              ]"
            >
              {{ entry.percent }}%
            </span>
          </div>
          <div class="h-1 w-full overflow-hidden rounded-full bg-surface-muted" aria-hidden="true">
            <div
              :class="['h-full rounded-full', diskBarToneClass(entry.percent)]"
              :style="{ width: `${entry.percent}%` }"
            />
          </div>
          <span class="font-mono text-3xs text-fg-subtle tabular-nums">
            {{ formatBytes(entry.usedBytes) }} / {{ formatBytes(entry.totalBytes) }}
          </span>
        </button>
      </div>
    </section>

    <div class="grid grid-cols-1 items-start gap-5 lg:grid-cols-2">
      <section class="flex flex-col overflow-hidden rounded-card border border-border bg-surface">
        <div class="flex items-center justify-between gap-3 border-b border-border px-4 py-3">
          <h2 class="text-section font-semibold text-fg">Server Health</h2>
          <span class="font-mono text-2xs text-fg-subtle">{{ totalServers }} registered</span>
        </div>

        <div v-if="loadingData" class="space-y-2 p-4">
          <Skeleton v-for="n in 3" :key="n" class="h-12 w-full" />
        </div>

        <EmptyState
          v-else-if="serverStore.servers.length === 0"
          title="No servers configured"
          description="Add an SSH or mTLS server to start monitoring containers."
          :icon="ServerIcon"
        >
          <Button size="sm" @click="router.push('/servers')">Add Server</Button>
        </EmptyState>

        <ul v-else class="max-h-80 divide-y divide-border overflow-y-auto dv-scroll" role="list">
          <li
            v-for="srv in serverStore.servers"
            :key="srv.id"
            class="flex items-center justify-between gap-2 px-3 py-2 transition-colors hover:bg-surface-muted/60"
          >
            <button
              type="button"
              class="flex min-w-0 flex-1 items-center gap-3 rounded-control px-1 py-0.5 text-left cursor-pointer"
              :aria-label="`Open containers for ${srv.name}`"
              @click="openServerContainers(srv.id)"
            >
              <div
                class="flex h-7 w-7 shrink-0 items-center justify-center rounded-control bg-surface-muted text-fg-subtle"
              >
                <ServerIcon class="h-3.5 w-3.5" aria-hidden="true" />
              </div>
              <div class="min-w-0 flex-1">
                <div class="flex flex-wrap items-center gap-2">
                  <span class="truncate text-body font-medium text-fg">{{ srv.name }}</span>
                  <Badge variant="outline" class="font-mono uppercase">
                    {{ srv.transportMode }}
                  </Badge>
                </div>
                <p class="mt-0.5 truncate font-mono text-2xs text-fg-subtle">
                  {{ srv.host }}:{{ srv.port }}
                </p>
              </div>
            </button>

            <div class="flex shrink-0 items-center gap-2">
              <span
                v-if="diskPercentForServer(srv.id) !== null"
                :class="[
                  'hidden rounded-badge bg-surface-muted px-1.5 py-0.5 font-mono text-3xs tabular-nums sm:inline-block',
                  diskToneClass(diskPercentForServer(srv.id)!),
                ]"
              >
                Disk {{ diskPercentForServer(srv.id) }}%
              </span>

              <Button
                v-if="isServerDisconnected(srv.id)"
                variant="outline"
                size="xs"
                :aria-label="`Connect to ${srv.name}`"
                @click="handleInlineConnect(srv.id)"
              >
                <Plug class="h-3 w-3" aria-hidden="true" />
                Connect
              </Button>

              <StatusDot
                v-else
                :tone="toneForServer(srv.id)"
                :pulse="pulseForServer(srv.id)"
                class="shrink-0 text-2xs text-fg-muted"
              >
                <Loader2
                  v-if="pulseForServer(srv.id)"
                  class="mr-1 inline h-3 w-3 animate-spin"
                  aria-hidden="true"
                />
                {{ connectionStore.getDisplayMeta(srv.id).label }}
              </StatusDot>
            </div>
          </li>
        </ul>
      </section>

      <section class="flex flex-col overflow-hidden rounded-card border border-border bg-surface">
        <div class="flex items-center justify-between gap-3 border-b border-border px-4 py-3">
          <h2 class="text-section font-semibold text-fg">Recent Docker Events</h2>
          <Activity class="h-4 w-4 text-fg-subtle" aria-hidden="true" />
        </div>

        <div v-if="loadingData" class="space-y-2 p-4">
          <Skeleton v-for="n in 3" :key="n" class="h-11 w-full" />
        </div>

        <EmptyState
          v-else-if="recentEvents.length === 0"
          title="No recent events"
          description="Lifecycle events from connected hosts will appear here."
          :icon="Activity"
        />

        <ul v-else class="max-h-80 divide-y divide-border overflow-y-auto dv-scroll" role="list">
          <li v-for="evt in recentEvents" :key="evt.id">
            <button
              type="button"
              class="flex w-full items-start gap-3 px-4 py-2.5 text-left transition-colors hover:bg-surface-muted/60 cursor-pointer"
              :aria-label="`Inspect logs for ${evt.actorName} on ${evt.serverName}`"
              @click="openEventLogs(evt)"
            >
              <span class="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-accent" aria-hidden="true" />
              <div class="min-w-0 flex-1">
                <div class="flex flex-wrap items-center gap-2">
                  <span class="truncate text-body font-medium text-fg">{{ evt.actorName }}</span>
                  <Badge class="font-mono">{{ evt.action }}</Badge>
                </div>
                <p class="mt-0.5 truncate font-mono text-2xs text-fg-subtle">
                  {{ evt.serverName }} · {{ evt.actorId.slice(0, 12) }}
                </p>
              </div>
              <span class="shrink-0 font-mono text-2xs text-fg-subtle">
                {{ formatTimeShort(evt.timestamp) }}
              </span>
            </button>
          </li>
        </ul>
      </section>
    </div>
  </div>
</template>
