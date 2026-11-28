<script setup lang="ts">
import {
  computed,
  onActivated,
  onDeactivated,
  onMounted,
  onUnmounted,
  ref,
  shallowRef,
  watch,
} from 'vue';
import { useRouter } from 'vue-router';
import {
  Activity,
  ArrowUpRight,
  Box,
  HardDrive,
  Loader2,
  Plug,
  Server as ServerIcon,
} from 'lucide-vue-next';
import MetricSummaryCard from '@/components/dashboard/MetricSummaryCard.vue';
import ServerDisconnectedState from '@/components/servers/ServerDisconnectedState.vue';
import Badge from '@/components/ui/Badge.vue';
import Button from '@/components/ui/Button.vue';
import EmptyState from '@/components/ui/EmptyState.vue';
import PageHeader from '@/components/ui/PageHeader.vue';
import SegmentedControl, { type SegmentedOption } from '@/components/ui/SegmentedControl.vue';
import Skeleton from '@/components/ui/Skeleton.vue';
import StatusDot, { type StatusTone } from '@/components/ui/StatusDot.vue';
import {
  getLatestContainerStatsMap,
  isServerBackgroundStatsActive,
} from '@/composables/useMetrics';
import { useServers } from '@/composables/useServers';
import { IpcChannel } from '@/services/tauri/channel';
import { getIpcClient } from '@/services/tauri/client';
import { useConnectionStore } from '@/stores/connection';
import { useServerStore } from '@/stores/server';
import type { Container, ContainerStatsFrame, DockerEvent } from '@/types/ipc';
import {
  formatBytes,
  formatBytesPerSec,
  formatCpuPercent,
  formatTimeShort,
  formatUptime,
} from '@/utils/formatters';

defineOptions({ name: 'OverviewView' });

const router = useRouter();
const serverStore = useServerStore();
const connectionStore = useConnectionStore();
const { loadServers, connectServer } = useServers();

const overviewScope = computed(() => serverStore.overviewScope);
const workloadSortBy = ref<'cpu' | 'memory'>('cpu');
const eventFilterMode = ref<'all' | 'lifecycle'>('all');
const workloadSortOptions: SegmentedOption[] = [
  { value: 'cpu', label: 'CPU' },
  { value: 'memory', label: 'Mem' },
];
const eventFilterOptions: SegmentedOption[] = [
  { value: 'all', label: 'All' },
  { value: 'lifecycle', label: 'Lifecycle' },
];
const loadingData = ref(true);
const containersByServer = shallowRef<Record<string, Container[]>>({});
const liveStatsByServer = shallowRef<Record<string, Record<string, ContainerStatsFrame>>>({});
const recentEvents = shallowRef<DockerEvent[]>([]);
const eventSessions: Array<{ sessionId: string; channel: IpcChannel<DockerEvent> }> = [];
const statsSessions: Array<{ sessionId: string; channel: IpcChannel<ContainerStatsFrame> }> = [];
let isUnmounted = false;
let isViewActive = true;
let streamGen = 0;
let statsGen = 0;

const selectedSingleServer = computed(() =>
  overviewScope.value === 'single' ? serverStore.selectedServer : null,
);

const selectedSingleInfo = computed(() =>
  selectedSingleServer.value
    ? (serverStore.metadataByServer[selectedSingleServer.value.id] ?? null)
    : null,
);

const selectedSingleMeta = computed(() =>
  selectedSingleServer.value ? connectionStore.getDisplayMeta(selectedSingleServer.value.id) : null,
);

const AGENT_HARD_CEILING_BYTES = 50 * 1024 * 1024;

function agentMetricsForServer(serverId: string) {
  const frame = serverStore.latestHostMetricsByServer[serverId];
  if (frame?.agentRssBytes !== undefined) {
    return {
      rssBytes: frame.agentRssBytes,
      cpuPercent: frame.agentCpuPercent ?? 0,
      memoryLimitBytes: frame.agentMemoryLimitBytes ?? 36 * 1024 * 1024,
      goroutines: frame.agentGoroutines ?? 0,
    };
  }
  return connectionStore.healthByServer[serverId]?.agentMetrics ?? null;
}

const selectedSingleAgentMetrics = computed(() =>
  selectedSingleServer.value ? agentMetricsForServer(selectedSingleServer.value.id) : null,
);

const selectedSingleHostSubtitle = computed(() => {
  const base = selectedSingleInfo.value
    ? `Docker ${selectedSingleInfo.value.dockerVersion} · ${selectedSingleInfo.value.architecture}`
    : (selectedSingleServer.value?.host ?? '');
  if (!selectedSingleAgentMetrics.value) return base;
  return `${base} · Agent ${formatBytes(selectedSingleAgentMetrics.value.rssBytes)} / 50 MiB`;
});

const selectedSingleHostInfoText = computed(() => {
  const m = selectedSingleAgentMetrics.value;
  if (!m) return undefined;
  const softLimit = m.memoryLimitBytes > 0 ? formatBytes(m.memoryLimitBytes) : '36 MiB';
  return `hako-agent RSS is ${formatBytes(m.rssBytes)} (50 MiB systemd ceiling, ${softLimit} Go soft limit), ${formatCpuPercent(m.cpuPercent)} CPU, ${m.goroutines} goroutines.`;
});

function agentRssPercent(rssBytes: number): number {
  return Math.min(100, Number(((rssBytes / AGENT_HARD_CEILING_BYTES) * 100).toFixed(1)));
}

function agentRssToneClass(rssBytes: number): string {
  const pct = agentRssPercent(rssBytes);
  if (pct >= 85) return 'text-danger';
  if (pct >= 70) return 'text-warning';
  return 'text-fg-muted';
}

const isSelectedSingleDisconnected = computed(() => {
  const srv = selectedSingleServer.value;
  if (!srv) return false;
  const state = connectionStore.statusByServer[srv.id] ?? 'DISCONNECTED';
  return (
    state === 'DISCONNECTED' ||
    state === 'CONNECTING' ||
    state === 'AUTHENTICATING' ||
    state === 'RECONNECTING'
  );
});

const headerDescription = computed(() => {
  if (overviewScope.value === 'single' && selectedSingleServer.value) {
    const srv = selectedSingleServer.value;
    return `${srv.name} · ${srv.host}:${srv.port} · ${srv.transportMode.toUpperCase()}`;
  }
  return 'Fleet health, container counts, and live Docker lifecycle events.';
});

const totalServers = computed(() => serverStore.servers.length);
const connectedServers = computed(() =>
  serverStore.servers.filter((s) => connectionStore.isConnected(s.id)),
);
const scopedConnectedServers = computed(() => {
  if (overviewScope.value === 'single') {
    const srv = selectedSingleServer.value;
    if (!srv || !connectionStore.isConnected(srv.id)) return [];
    return [srv];
  }
  return connectedServers.value;
});
const disconnectedServersCount = computed(() => totalServers.value - connectedServers.value.length);

const excludedNote = computed(() => {
  if (overviewScope.value === 'single') return undefined;
  if (disconnectedServersCount.value <= 0) return undefined;
  return `${disconnectedServersCount.value} unavailable excluded`;
});

const scopedContainers = computed(() =>
  scopedConnectedServers.value.flatMap((s) => {
    const list = containersByServer.value[s.id] ?? [];
    const statsMap = isServerBackgroundStatsActive(s.id)
      ? getLatestContainerStatsMap(s.id)
      : liveStatsByServer.value[s.id];
    if (!statsMap) return list;
    return list.map((ctr) => {
      if (ctr.state !== 'running' && ctr.state !== 'paused') {
        return ctr;
      }
      const frame = statsMap[ctr.id];
      if (!frame) return ctr;
      return {
        ...ctr,
        cpuPercent: frame.cpuPercent,
        memoryUsedBytes: frame.memoryUsedBytes,
        memoryLimitBytes: frame.memoryLimitBytes,
      };
    });
  }),
);

type WorkloadEntry = Container & {
  networkRxBytesPerSec: number;
  networkTxBytesPerSec: number;
};

const runningWorkloads = computed<WorkloadEntry[]>(() => {
  const srv = selectedSingleServer.value;
  const statsMap = srv
    ? isServerBackgroundStatsActive(srv.id)
      ? getLatestContainerStatsMap(srv.id)
      : liveStatsByServer.value[srv.id]
    : undefined;

  return scopedContainers.value
    .filter((c) => c.state === 'running')
    .map((c) => {
      const frame = statsMap?.[c.id];
      return {
        ...c,
        networkRxBytesPerSec: frame?.networkRxBytesPerSec ?? 0,
        networkTxBytesPerSec: frame?.networkTxBytesPerSec ?? 0,
      };
    })
    .sort((a, b) => {
      if (workloadSortBy.value === 'memory') {
        return b.memoryUsedBytes - a.memoryUsedBytes || b.cpuPercent - a.cpuPercent;
      }
      return b.cpuPercent - a.cpuPercent || b.memoryUsedBytes - a.memoryUsedBytes;
    });
});

const runningContainersCount = computed(
  () => scopedContainers.value.filter((c) => c.state === 'running').length,
);

const stoppedContainersCount = computed(
  () => scopedContainers.value.filter((c) => c.state !== 'running').length,
);

const totalContainerCount = computed(() => scopedContainers.value.length);

const aggregateCpuPercent = computed(() => {
  if (scopedConnectedServers.value.length === 0) return '0.0%';
  const totalCpu = scopedContainers.value.reduce((acc, c) => acc + c.cpuPercent, 0);
  return formatCpuPercent(totalCpu);
});

const aggregateCpuValue = computed(() =>
  scopedContainers.value.reduce((acc, c) => acc + c.cpuPercent, 0),
);

const totalHostCpuCores = computed(() =>
  scopedConnectedServers.value.reduce(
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

const aggregateCpuSubtitle = computed(() => {
  if (totalHostCpuCores.value > 0) {
    return `Across ${totalHostCpuCores.value} host cores`;
  }
  return overviewScope.value === 'single' ? 'Across host cores' : 'Across reachable hosts';
});

const memoryUsedBytes = computed(() =>
  scopedContainers.value.reduce((acc, c) => acc + c.memoryUsedBytes, 0),
);

const totalHostMemoryBytes = computed(() =>
  scopedConnectedServers.value.reduce(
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

const singleHostBarPercent = computed(() => {
  const srv = selectedSingleServer.value;
  if (!srv) return 0;
  return connectionStore.isConnected(srv.id) ? 100 : 0;
});

const containersBarPercent = computed(() =>
  totalContainerCount.value > 0
    ? (runningContainersCount.value / totalContainerCount.value) * 100
    : 0,
);

const sampledHostDiskEntries = computed(() =>
  scopedConnectedServers.value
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

const scopedEvents = computed(() => {
  if (overviewScope.value === 'single' && selectedSingleServer.value) {
    const sid = selectedSingleServer.value.id;
    return recentEvents.value.filter((evt) => evt.serverId === sid);
  }
  return recentEvents.value;
});

function isExecProbeEvent(action: string): boolean {
  const lower = action.trim().toLowerCase();
  return (
    lower.startsWith('exec_create') ||
    lower.startsWith('exec_start') ||
    lower.startsWith('exec_die') ||
    lower.startsWith('exec_detach')
  );
}

const filteredEvents = computed(() => {
  if (eventFilterMode.value === 'lifecycle') {
    return scopedEvents.value.filter((evt) => !isExecProbeEvent(evt.action));
  }
  return scopedEvents.value;
});

const hiddenExecEventsCount = computed(() =>
  eventFilterMode.value === 'lifecycle'
    ? scopedEvents.value.length - filteredEvents.value.length
    : 0,
);

function formatWorkloadImage(image: string): string {
  const digestIdx = image.indexOf('@sha256:');
  return digestIdx > 0 ? image.slice(0, digestIdx) : image;
}

function workloadHealthState(status: string): 'healthy' | 'unhealthy' | 'starting' | null {
  if (/\(unhealthy\)/i.test(status)) return 'unhealthy';
  if (/\(health:\s*starting\)/i.test(status)) return 'starting';
  if (/\(healthy\)/i.test(status)) return 'healthy';
  return null;
}

function workloadTone(status: string): StatusTone {
  const health = workloadHealthState(status);
  if (health === 'unhealthy') return 'danger';
  if (health === 'starting') return 'warning';
  return 'success';
}

function workloadCpuPercentWidth(cpuPercent: number): number {
  const hostCores = selectedSingleInfo.value?.cpuCores ?? 0;
  const normalized = hostCores > 0 ? (cpuPercent / (hostCores * 100)) * 100 : cpuPercent;
  return Math.max(cpuPercent > 0 ? 4 : 0, Math.min(100, normalized));
}

function workloadMemorySharePercent(ctr: Container): number {
  const denominator = ctr.memoryLimitBytes > 0 ? ctr.memoryLimitBytes : totalHostMemoryBytes.value;
  if (denominator <= 0) return 0;
  return Math.max(
    ctr.memoryUsedBytes > 0 ? 3 : 0,
    Math.min(100, (ctr.memoryUsedBytes / denominator) * 100),
  );
}

function workloadMemoryBarClass(ctr: Container): string {
  if (ctr.memoryLimitBytes > 0) {
    const pct = (ctr.memoryUsedBytes / ctr.memoryLimitBytes) * 100;
    if (pct >= 90) return 'bg-danger';
    if (pct >= 75) return 'bg-warning';
  }
  return 'bg-chart-memory';
}

function workloadMemoryMeta(ctr: Container): string {
  if (ctr.memoryLimitBytes > 0) {
    const pct = Math.round((ctr.memoryUsedBytes / ctr.memoryLimitBytes) * 100);
    return `${pct}% of ${formatBytes(ctr.memoryLimitBytes)}`;
  }
  if (totalHostMemoryBytes.value > 0) {
    const pct = ((ctr.memoryUsedBytes / totalHostMemoryBytes.value) * 100).toFixed(1);
    return `${pct}% host`;
  }
  return 'no limit';
}

function eventCategory(action: string): 'success' | 'danger' | 'warning' | 'neutral' {
  const lower = action.trim().toLowerCase();
  if (lower.includes('unhealthy')) {
    return 'danger';
  }
  if (
    lower === 'die' ||
    lower === 'kill' ||
    lower === 'oom' ||
    lower === 'destroy' ||
    lower === 'delete' ||
    lower === 'remove'
  ) {
    return 'danger';
  }
  if (
    lower === 'stop' ||
    lower === 'pause' ||
    lower === 'restart' ||
    lower === 'disconnect' ||
    lower === 'unmount' ||
    lower === 'prune' ||
    lower.startsWith('exec_die') ||
    lower.startsWith('exec_detach')
  ) {
    return 'warning';
  }
  if (
    lower === 'start' ||
    lower === 'unpause' ||
    lower === 'create' ||
    lower === 'connect' ||
    lower === 'mount' ||
    lower === 'pull' ||
    lower.startsWith('exec_start') ||
    lower.startsWith('exec_create') ||
    lower.includes('healthy')
  ) {
    return 'success';
  }
  return 'neutral';
}

function eventTone(action: string): StatusTone {
  return eventCategory(action);
}

function eventBadgeVariant(action: string): 'success' | 'danger' | 'warning' | 'outline' {
  const cat = eventCategory(action);
  if (cat === 'neutral') return 'outline';
  return cat;
}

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

function openContainerDetail(serverId: string, containerId: string) {
  serverStore.selectServer(serverId);
  void router.push(
    `/containers/${encodeURIComponent(serverId)}/${encodeURIComponent(containerId)}`,
  );
}

async function handleSelectedConnected() {
  await refreshOverviewData();
  if (!isUnmounted) {
    await Promise.all([startEventStreams(), startStatsStreams()]);
  }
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

async function sampleServerHostDisk(serverId: string) {
  const client = getIpcClient();
  if (!serverStore.latestHostMetricsByServer[serverId]) {
    try {
      const persisted = await client.hostMetricsHistory(serverId);
      const newest = persisted.length > 0 ? persisted[persisted.length - 1] : undefined;
      if (!isUnmounted && newest && !serverStore.latestHostMetricsByServer[serverId]) {
        serverStore.setHostMetricsFrame(serverId, newest);
      }
    } catch {
      // Ignore history hydration errors on overview
    }
  }
  try {
    const sample = await client.hostMetricsSample(serverId);
    if (!isUnmounted && sample.diskTotalBytes > 0) {
      serverStore.setHostMetricsFrame(serverId, sample);
    }
  } catch {
    // Keep existing frame or fallback Monitoring prompt if agent is unreachable
  }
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
        const [containers] = await Promise.all([
          client.containerList(srv.id).catch(() => [] as Container[]),
          sampleServerHostDisk(srv.id),
        ]);
        nextContainers[srv.id] = containers;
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

function mergeDockerEvents(
  existing: DockerEvent[],
  incoming: DockerEvent[],
  limit = 50,
): DockerEvent[] {
  const seen = new Set<string>();
  const deduped: DockerEvent[] = [];
  for (const evt of [...existing, ...incoming]) {
    const key = evt.id
      ? `${evt.serverId}:${evt.id}`
      : `${evt.serverId}:${evt.timestamp}:${evt.action}:${evt.actorId}`;
    if (seen.has(key)) continue;
    seen.add(key);
    deduped.push(evt);
  }
  deduped.sort((a, b) => {
    const ta = Date.parse(a.timestamp);
    const tb = Date.parse(b.timestamp);
    const validA = Number.isFinite(ta);
    const validB = Number.isFinite(tb);
    if (validA && validB && tb !== ta) return tb - ta;
    if (validB && !validA) return 1;
    if (validA && !validB) return -1;
    return 0;
  });
  return deduped.slice(0, limit);
}

async function loadEventHistory() {
  try {
    const persisted = await getIpcClient().dockerEventsHistory();
    if (isUnmounted || persisted.length === 0) return;
    recentEvents.value = mergeDockerEvents(recentEvents.value, persisted);
  } catch {
    // Ignore persisted event history errors
  }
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
      recentEvents.value = mergeDockerEvents([evt], recentEvents.value);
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

async function stopStatsStreams() {
  const client = getIpcClient();
  const sessions = [...statsSessions];
  statsSessions.length = 0;
  await Promise.all(
    sessions.map(async ({ sessionId, channel }) => {
      channel.close();
      try {
        await client.containerStatsStop(sessionId);
      } catch {
        // Ignore cleanup failures
      }
    }),
  );
}

async function startStatsStreams() {
  const gen = ++statsGen;
  await stopStatsStreams();
  if (isUnmounted || gen !== statsGen) return;
  const client = getIpcClient();
  const nextLive: Record<string, Record<string, ContainerStatsFrame>> = {};
  for (const srv of connectedServers.value) {
    if (liveStatsByServer.value[srv.id]) {
      nextLive[srv.id] = liveStatsByServer.value[srv.id]!;
    }
  }
  liveStatsByServer.value = nextLive;

  for (const srv of connectedServers.value) {
    if (isUnmounted || gen !== statsGen) return;
    if (isServerBackgroundStatsActive(srv.id)) continue;
    const activeIds = (containersByServer.value[srv.id] ?? [])
      .filter((c) => c.state === 'running' || c.state === 'paused')
      .map((c) => c.id);
    if (activeIds.length === 0) continue;

    const channel = new IpcChannel<ContainerStatsFrame>();
    channel.onmessage = (frame) => {
      const currentServerStats = liveStatsByServer.value[srv.id] ?? {};
      liveStatsByServer.value = {
        ...liveStatsByServer.value,
        [srv.id]: {
          ...currentServerStats,
          [frame.containerId]: frame,
        },
      };
    };
    try {
      const sessionId = await client.containerStatsStart(srv.id, activeIds, channel);
      if (isUnmounted || gen !== statsGen || channel.isClosed) {
        channel.close();
        try {
          await client.containerStatsStop(sessionId);
        } catch {
          // Ignore cleanup failures
        }
        return;
      }
      statsSessions.push({ sessionId, channel });
    } catch {
      channel.close();
    }
  }
}

onMounted(async () => {
  await Promise.all([refreshOverviewData(), loadEventHistory()]);
  if (!isUnmounted) {
    const tasks: Array<Promise<void>> = [startEventStreams()];
    if (isViewActive) {
      tasks.push(startStatsStreams());
    }
    await Promise.all(tasks);
  }
});

onActivated(async () => {
  if (isViewActive) return;
  isViewActive = true;
  await refreshOverviewData();
  if (!isUnmounted && isViewActive) {
    await startStatsStreams();
  }
});

onDeactivated(() => {
  isViewActive = false;
  statsGen += 1;
  void stopStatsStreams();
});

watch(
  () => connectionStore.connectedServerIds.join(','),
  async () => {
    await refreshOverviewData();
    if (!isUnmounted) {
      const tasks: Array<Promise<void>> = [startEventStreams()];
      if (isViewActive) {
        tasks.push(startStatsStreams());
      }
      await Promise.all(tasks);
    }
  },
);

onUnmounted(() => {
  isUnmounted = true;
  isViewActive = false;
  streamGen += 1;
  statsGen += 1;
  void stopEventStreams();
  void stopStatsStreams();
});
</script>

<template>
  <div class="flex flex-col gap-6 lg:min-h-0 lg:flex-1">
    <PageHeader class="shrink-0" title="Overview" :description="headerDescription">
      <template #actions>
        <Button variant="outline" size="sm" @click="router.push('/servers')">
          <ServerIcon class="h-3.5 w-3.5" aria-hidden="true" />
          Manage Servers
        </Button>
      </template>
    </PageHeader>

    <div
      v-if="overviewScope === 'single' && !selectedSingleServer"
      class="rounded-card border border-border bg-surface"
    >
      <EmptyState
        title="No servers configured"
        description="Add an SSH or mTLS server to inspect individual host status."
        :icon="ServerIcon"
      >
        <Button size="sm" @click="router.push('/servers')">Add Server</Button>
      </EmptyState>
    </div>

    <ServerDisconnectedState
      v-else-if="overviewScope === 'single' && selectedSingleServer && isSelectedSingleDisconnected"
      :server="selectedSingleServer"
      @connected="handleSelectedConnected"
    />

    <template v-else>
      <section
        :aria-label="overviewScope === 'single' ? 'Server summary' : 'Fleet summary'"
        class="grid shrink-0 grid-cols-1 gap-px overflow-hidden rounded-card border border-border bg-border sm:grid-cols-2 xl:grid-cols-4"
      >
        <MetricSummaryCard
          v-if="overviewScope === 'all'"
          class="bg-surface"
          title="Servers"
          :value="`${connectedServers.length} / ${totalServers}`"
          :subtitle="`${disconnectedServersCount} disconnected`"
          :bar-percent="serversBarPercent"
          bar-tone="success"
          :loading="loadingData"
        />
        <MetricSummaryCard
          v-else
          class="bg-surface"
          title="Host Status"
          :value="selectedSingleMeta?.label ?? 'Connected'"
          :value-detail="
            selectedSingleInfo ? `up ${formatUptime(selectedSingleInfo.uptimeSeconds)}` : undefined
          "
          :subtitle="selectedSingleHostSubtitle"
          :info-text="selectedSingleHostInfoText"
          :bar-percent="singleHostBarPercent"
          :bar-tone="selectedSingleMeta?.severity === 'warning' ? 'warning' : 'success'"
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
          :title="overviewScope === 'single' ? 'Container CPU' : 'Aggregate CPU'"
          :value="aggregateCpuPercent"
          :subtitle="aggregateCpuSubtitle"
          :excluded-note="excludedNote"
          info-text="Sum of active container CPU percentages normalized against connected host CPU cores."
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
        v-if="!loadingData && scopedConnectedServers.length > 0"
        aria-label="Host disk pressure"
        class="shrink-0 rounded-card border border-border bg-surface px-4 py-3"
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
            @click="openServerMonitoring(scopedConnectedServers[0]!.id)"
          >
            Sample in Monitoring
            <ArrowUpRight class="h-3 w-3" aria-hidden="true" />
          </Button>
        </div>

        <p v-if="sampledHostDiskEntries.length === 0" class="mt-1.5 text-2xs text-fg-muted">
          Open Monitoring for
          {{
            overviewScope === 'single' && selectedSingleServer
              ? selectedSingleServer.name
              : 'a connected host'
          }}
          to sample root filesystem capacity without background polling.
        </p>

        <div
          v-else
          :class="[
            'mt-3 grid grid-cols-1 gap-3',
            sampledHostDiskEntries.length === 2
              ? 'sm:grid-cols-2'
              : sampledHostDiskEntries.length >= 3
                ? 'sm:grid-cols-2 lg:grid-cols-3'
                : '',
          ]"
        >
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
            <div
              class="h-1 w-full overflow-hidden rounded-full bg-surface-muted"
              aria-hidden="true"
            >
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

      <div class="grid grid-cols-1 items-stretch gap-5 lg:min-h-0 lg:flex-1 lg:grid-cols-2">
        <section
          v-if="overviewScope === 'all'"
          class="flex h-full min-h-0 min-w-0 flex-col overflow-hidden rounded-card border border-border bg-surface"
        >
          <div
            class="flex shrink-0 items-center justify-between gap-3 border-b border-border px-4 py-3"
          >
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

          <ul
            v-else
            class="min-h-0 max-h-112 flex-1 divide-y divide-border overflow-x-hidden overflow-y-auto dv-scroll lg:max-h-none"
            role="list"
          >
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
                  v-if="agentMetricsForServer(srv.id)"
                  :class="[
                    'hidden rounded-badge bg-surface-muted px-1.5 py-0.5 font-mono text-3xs tabular-nums md:inline-block',
                    agentRssToneClass(agentMetricsForServer(srv.id)!.rssBytes),
                  ]"
                >
                  Agent {{ formatBytes(agentMetricsForServer(srv.id)!.rssBytes) }}
                </span>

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

        <section
          v-else-if="selectedSingleServer"
          class="flex h-full min-h-0 min-w-0 flex-col overflow-hidden rounded-card border border-border bg-surface"
        >
          <div
            class="flex shrink-0 flex-wrap items-center justify-between gap-3 border-b border-border px-4 py-2.5"
          >
            <div class="flex items-baseline gap-2">
              <h2 class="text-section font-semibold text-fg">Host & Workloads</h2>
              <span v-if="!loadingData" class="font-mono text-2xs text-fg-subtle tabular-nums">
                {{ runningWorkloads.length }} running
              </span>
            </div>

            <div class="flex items-center gap-2">
              <SegmentedControl
                v-if="!loadingData && runningWorkloads.length > 0"
                v-model="workloadSortBy"
                :options="workloadSortOptions"
                aria-label="Sort workloads by"
              />
              <Button
                variant="ghost"
                size="xs"
                @click="openServerContainers(selectedSingleServer.id)"
              >
                All Containers
                <ArrowUpRight class="h-3 w-3" aria-hidden="true" />
              </Button>
            </div>
          </div>

          <div v-if="loadingData" class="space-y-2 p-4">
            <Skeleton v-for="n in 3" :key="n" class="h-11 w-full" />
          </div>

          <template v-else>
            <dl
              v-if="selectedSingleInfo"
              class="grid shrink-0 grid-cols-2 gap-x-4 gap-y-2 border-b border-border bg-surface-muted/30 px-4 py-2.5 text-2xs sm:grid-cols-4"
            >
              <div class="min-w-0">
                <dt class="text-3xs font-semibold uppercase tracking-widest text-fg-subtle">OS</dt>
                <dd class="mt-0.5 truncate text-fg" :title="selectedSingleInfo.osName">
                  {{ selectedSingleInfo.osName }}
                </dd>
              </div>
              <div class="min-w-0">
                <dt class="text-3xs font-semibold uppercase tracking-widest text-fg-subtle">
                  Docker
                </dt>
                <dd class="mt-0.5 truncate font-mono text-fg">
                  {{ selectedSingleInfo.dockerVersion }}
                </dd>
              </div>
              <div class="min-w-0">
                <dt class="text-3xs font-semibold uppercase tracking-widest text-fg-subtle">
                  Capacity
                </dt>
                <dd class="mt-0.5 truncate font-mono text-fg tabular-nums">
                  {{ selectedSingleInfo.cpuCores }}c ·
                  {{ formatBytes(selectedSingleInfo.memoryTotalBytes) }}
                </dd>
              </div>
              <div class="min-w-0">
                <dt class="text-3xs font-semibold uppercase tracking-widest text-fg-subtle">
                  Agent
                </dt>
                <dd
                  class="mt-0.5 truncate font-mono text-fg tabular-nums"
                  :title="
                    selectedSingleAgentMetrics
                      ? `v${selectedSingleInfo.agentVersion} · ${formatBytes(selectedSingleAgentMetrics.rssBytes)} RSS · ${formatCpuPercent(selectedSingleAgentMetrics.cpuPercent)} CPU`
                      : `v${selectedSingleInfo.agentVersion}`
                  "
                >
                  v{{ selectedSingleInfo.agentVersion }}
                  <span v-if="selectedSingleAgentMetrics" class="text-fg-muted">
                    · {{ formatBytes(selectedSingleAgentMetrics.rssBytes) }}
                  </span>
                </dd>
              </div>
            </dl>

            <EmptyState
              v-if="runningWorkloads.length === 0"
              title="No running containers"
              description="Start a container on this host to view live resource workloads."
              :icon="Box"
            />

            <template v-else>
              <div
                class="grid shrink-0 grid-cols-[minmax(0,1fr)_5.5rem_7.5rem] items-center gap-3 border-b border-border bg-surface-muted/40 px-4 py-1.5 text-3xs font-semibold uppercase tracking-widest text-fg-subtle sm:grid-cols-[minmax(0,1fr)_6.5rem_8.5rem]"
              >
                <span>Container</span>
                <span class="text-right">CPU</span>
                <span class="text-right">Memory</span>
              </div>

              <ul
                class="min-h-0 max-h-112 flex-1 divide-y divide-border overflow-x-hidden overflow-y-auto dv-scroll lg:max-h-none"
                role="list"
              >
                <li v-for="ctr in runningWorkloads" :key="ctr.id">
                  <button
                    type="button"
                    class="grid w-full grid-cols-[minmax(0,1fr)_5.5rem_7.5rem] items-center gap-3 px-4 py-2.5 text-left transition-colors hover:bg-surface-muted/60 cursor-pointer sm:grid-cols-[minmax(0,1fr)_6.5rem_8.5rem]"
                    :aria-label="`Inspect container ${ctr.name}`"
                    @click="openContainerDetail(selectedSingleServer.id, ctr.id)"
                  >
                    <div class="min-w-0">
                      <div class="flex min-w-0 items-center gap-2">
                        <StatusDot :tone="workloadTone(ctr.status)" />
                        <span class="truncate text-body font-medium text-fg">{{ ctr.name }}</span>
                        <Badge
                          v-if="ctr.composeProject"
                          variant="outline"
                          class="hidden shrink-0 font-mono text-3xs sm:inline-flex"
                        >
                          {{ ctr.composeProject }}
                        </Badge>
                        <Badge
                          v-if="workloadHealthState(ctr.status) === 'unhealthy'"
                          variant="danger"
                          class="shrink-0 text-3xs"
                        >
                          unhealthy
                        </Badge>
                      </div>
                      <p
                        class="mt-0.5 flex min-w-0 items-center gap-1.5 pl-4 font-mono text-2xs text-fg-subtle"
                      >
                        <span class="truncate" :title="ctr.image">{{
                          formatWorkloadImage(ctr.image)
                        }}</span>
                        <span
                          v-if="ctr.networkRxBytesPerSec + ctr.networkTxBytesPerSec > 0"
                          class="hidden shrink-0 text-3xs text-fg-muted xl:inline"
                        >
                          ·
                          {{
                            formatBytesPerSec(ctr.networkRxBytesPerSec + ctr.networkTxBytesPerSec)
                          }}
                        </span>
                      </p>
                    </div>

                    <div class="min-w-0">
                      <div class="text-right font-mono text-2xs font-medium text-fg tabular-nums">
                        {{ formatCpuPercent(ctr.cpuPercent) }}
                      </div>
                      <div
                        class="mt-1 h-1 w-full overflow-hidden rounded-full bg-surface-muted"
                        aria-hidden="true"
                      >
                        <div
                          class="h-full rounded-full bg-chart-cpu transition-[width] duration-300"
                          :style="{ width: `${workloadCpuPercentWidth(ctr.cpuPercent)}%` }"
                        />
                      </div>
                    </div>

                    <div class="min-w-0">
                      <div class="flex items-baseline justify-end gap-1.5 font-mono tabular-nums">
                        <span class="text-2xs font-medium text-fg">
                          {{ formatBytes(ctr.memoryUsedBytes) }}
                        </span>
                        <span class="hidden text-3xs text-fg-subtle sm:inline">
                          {{ workloadMemoryMeta(ctr) }}
                        </span>
                      </div>
                      <div
                        class="mt-1 h-1 w-full overflow-hidden rounded-full bg-surface-muted"
                        aria-hidden="true"
                      >
                        <div
                          :class="[
                            'h-full rounded-full transition-[width] duration-300',
                            workloadMemoryBarClass(ctr),
                          ]"
                          :style="{ width: `${workloadMemorySharePercent(ctr)}%` }"
                        />
                      </div>
                    </div>
                  </button>
                </li>
              </ul>
            </template>
          </template>
        </section>

        <section
          class="flex h-full min-h-0 min-w-0 flex-col overflow-hidden rounded-card border border-border bg-surface"
        >
          <div
            class="flex shrink-0 flex-wrap items-center justify-between gap-3 border-b border-border px-4 py-2.5"
          >
            <div class="flex items-baseline gap-2">
              <h2 class="text-section font-semibold text-fg">Recent Docker Events</h2>
              <span v-if="!loadingData" class="font-mono text-2xs text-fg-subtle tabular-nums">
                {{ filteredEvents.length }}
              </span>
            </div>

            <div class="flex items-center gap-2">
              <SegmentedControl
                v-if="!loadingData && scopedEvents.length > 0"
                v-model="eventFilterMode"
                :options="eventFilterOptions"
                aria-label="Filter Docker events"
              />
              <Activity class="h-4 w-4 text-fg-subtle" aria-hidden="true" />
            </div>
          </div>

          <div v-if="loadingData" class="space-y-2 p-4">
            <Skeleton v-for="n in 3" :key="n" class="h-11 w-full" />
          </div>

          <EmptyState
            v-else-if="scopedEvents.length === 0"
            title="No recent events"
            :description="
              overviewScope === 'single' && selectedSingleServer
                ? `Lifecycle events from ${selectedSingleServer.name} will appear here.`
                : 'Lifecycle events from connected hosts will appear here.'
            "
            :icon="Activity"
          />

          <EmptyState
            v-else-if="filteredEvents.length === 0"
            title="No lifecycle events"
            :description="`${hiddenExecEventsCount} healthcheck exec event${hiddenExecEventsCount === 1 ? '' : 's'} hidden.`"
            :icon="Activity"
          >
            <Button variant="outline" size="xs" @click="eventFilterMode = 'all'">
              Show All Events
            </Button>
          </EmptyState>

          <ul
            v-else
            class="min-h-0 max-h-112 flex-1 divide-y divide-border overflow-x-hidden overflow-y-auto dv-scroll lg:max-h-none"
            role="list"
          >
            <li v-for="evt in filteredEvents" :key="evt.id" class="min-w-0">
              <button
                type="button"
                class="flex w-full min-w-0 items-start gap-3 overflow-hidden px-4 py-2.5 text-left transition-colors hover:bg-surface-muted/60 cursor-pointer"
                :aria-label="`Inspect logs for ${evt.actorName} on ${evt.serverName}`"
                @click="openEventLogs(evt)"
              >
                <StatusDot :tone="eventTone(evt.action)" class="mt-1.5 shrink-0" />
                <div class="min-w-0 flex-1 overflow-hidden">
                  <div class="flex min-w-0 items-baseline justify-between gap-2">
                    <div class="flex min-w-0 items-baseline gap-2">
                      <span class="truncate text-body font-medium text-fg">
                        {{ evt.actorName }}
                      </span>
                      <span class="hidden shrink-0 font-mono text-3xs text-fg-subtle sm:inline">
                        {{ evt.serverName }} · {{ evt.actorId.slice(0, 12) }}
                      </span>
                    </div>
                    <span class="shrink-0 font-mono text-2xs text-fg-subtle tabular-nums">
                      {{ formatTimeShort(evt.timestamp) }}
                    </span>
                  </div>
                  <div class="mt-1 flex min-w-0 items-center">
                    <Badge
                      :variant="eventBadgeVariant(evt.action)"
                      class="max-w-full min-w-0 overflow-hidden font-mono"
                      :title="evt.action"
                    >
                      <span class="min-w-0 truncate">{{ evt.action }}</span>
                    </Badge>
                  </div>
                </div>
              </button>
            </li>
          </ul>
        </section>
      </div>
    </template>
  </div>
</template>
