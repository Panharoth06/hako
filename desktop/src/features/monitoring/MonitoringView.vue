<script setup lang="ts">
import { computed, onMounted, watch } from 'vue';

defineOptions({ name: 'MonitoringView' });
import ResourceLineChart from '@/components/charts/ResourceLineChart.vue';
import ServerDisconnectedState from '@/components/servers/ServerDisconnectedState.vue';
import EmptyState from '@/components/ui/EmptyState.vue';
import ErrorBanner from '@/components/ui/ErrorBanner.vue';
import InfoDisclosure from '@/components/ui/InfoDisclosure.vue';
import PageHeader from '@/components/ui/PageHeader.vue';
import SegmentedControl, { type SegmentedOption } from '@/components/ui/SegmentedControl.vue';
import Skeleton from '@/components/ui/Skeleton.vue';
import { Server as ServerIcon } from 'lucide-vue-next';
import { useHostMetrics } from '@/composables/useMetrics';
import { useServers } from '@/composables/useServers';
import { getChartThemePalette } from '@/lib/themeTokens';
import { useConnectionStore } from '@/stores/connection';
import {
  MONITORING_TIMELINE_OPTIONS,
  normalizeTimelineMinutes,
  usePreferencesStore,
} from '@/stores/preferences';
import { useServerStore } from '@/stores/server';
import {
  formatBytes,
  formatBytesPerSec,
  formatCpuPercent,
  formatTimelineLabel,
} from '@/utils/formatters';

const serverStore = useServerStore();
const connectionStore = useConnectionStore();
const preferencesStore = usePreferencesStore();
const { loadServers } = useServers();

const { windowedSamples, timeWindow, latest, error, start, stop } = useHostMetrics({
  timelineMinutes: () => preferencesStore.metricsTimelineMinutes,
});

const chartColors = computed(() => getChartThemePalette(preferencesStore.resolvedTheme));

const timelineOptions: SegmentedOption[] = MONITORING_TIMELINE_OPTIONS.map((minutes) => ({
  value: String(minutes),
  label: formatTimelineLabel(minutes),
}));

const timelineValue = computed({
  get: () => String(preferencesStore.metricsTimelineMinutes),
  set: (val: string) => {
    void preferencesStore.updatePreferences({
      metricsTimelineMinutes: normalizeTimelineMinutes(Number(val)),
    });
  },
});

const activeSamples = windowedSamples;

const activeChartWindow = computed(() => timeWindow.value ?? undefined);

const gapThresholdMs = computed(() =>
  Math.max(preferencesStore.metricsIntervalSeconds * 3500, 15_000),
);

const explicitConnectionState = computed(() => {
  const srv = serverStore.selectedServer;
  return srv ? connectionStore.statusByServer[srv.id] : undefined;
});

const isDisconnected = computed(
  () =>
    explicitConnectionState.value === 'DISCONNECTED' ||
    explicitConnectionState.value === 'CONNECTING' ||
    explicitConnectionState.value === 'AUTHENTICATING' ||
    explicitConnectionState.value === 'RECONNECTING',
);

const timestamps = computed(() =>
  activeSamples.value.map((f) => {
    const ts = Date.parse(f.timestamp);
    return Number.isFinite(ts) ? ts : Date.now();
  }),
);

const cpuSeries = computed(() => [
  {
    name: 'CPU',
    data: activeSamples.value.map((f) => f.cpuPercent),
    color: chartColors.value.cpu,
  },
]);

const memorySeries = computed(() => [
  {
    name: 'Memory',
    data: activeSamples.value.map((f) =>
      f.memoryTotalBytes > 0
        ? Number(((f.memoryUsedBytes / f.memoryTotalBytes) * 100).toFixed(1))
        : 0,
    ),
    color: chartColors.value.memory,
  },
]);

const networkSeries = computed(() => [
  {
    name: 'RX',
    data: activeSamples.value.map((f) => f.networkRxBytesPerSec),
    color: chartColors.value.ingress,
    lineStyleType: 'solid' as const,
  },
  {
    name: 'TX',
    data: activeSamples.value.map((f) => f.networkTxBytesPerSec),
    color: chartColors.value.egress,
    lineStyleType: 'dashed' as const,
  },
]);

const loadSeries = computed(() => [
  {
    name: '1m',
    data: activeSamples.value.map((f) => f.loadAvg1),
    color: chartColors.value.cpu,
    lineStyleType: 'solid' as const,
    lineWidth: 2,
  },
  {
    name: '5m',
    data: activeSamples.value.map((f) => f.loadAvg5),
    color: chartColors.value.axis,
    lineStyleType: 'solid' as const,
    lineWidth: 1.75,
  },
  {
    name: '15m',
    data: activeSamples.value.map((f) => f.loadAvg15),
    color: chartColors.value.text,
    lineStyleType: 'dashed' as const,
    lineWidth: 1.5,
  },
]);

const diskUsedPercent = computed(() => {
  if (!latest.value || latest.value.diskTotalBytes <= 0) return 0;
  return Math.min(
    100,
    Number(((latest.value.diskUsedBytes / latest.value.diskTotalBytes) * 100).toFixed(1)),
  );
});

const diskBarToneClass = computed(() => {
  if (diskUsedPercent.value >= 90) return 'bg-danger';
  if (diskUsedPercent.value >= 75) return 'bg-warning';
  return 'bg-accent';
});

const AGENT_HARD_CEILING_BYTES = 50 * 1024 * 1024;

const agentUsage = computed(() => {
  if (latest.value?.agentRssBytes !== undefined) {
    return {
      rssBytes: latest.value.agentRssBytes,
      cpuPercent: latest.value.agentCpuPercent ?? 0,
      memoryLimitBytes: latest.value.agentMemoryLimitBytes ?? 36 * 1024 * 1024,
      goroutines: latest.value.agentGoroutines ?? 0,
    };
  }
  const srv = serverStore.selectedServer;
  return srv ? (connectionStore.healthByServer[srv.id]?.agentMetrics ?? null) : null;
});

const agentRssPercent = computed(() => {
  if (!agentUsage.value) return 0;
  return Math.min(
    100,
    Number(((agentUsage.value.rssBytes / AGENT_HARD_CEILING_BYTES) * 100).toFixed(1)),
  );
});

const agentBarToneClass = computed(() => {
  if (agentRssPercent.value >= 85) return 'bg-danger';
  if (agentRssPercent.value >= 70) return 'bg-warning';
  return 'bg-accent';
});

async function startStream() {
  if (serverStore.loading) return;
  const srv = serverStore.selectedServer;
  if (!srv || isDisconnected.value) {
    await stop();
    return;
  }
  await start(srv.id, preferencesStore.metricsIntervalSeconds);
}

onMounted(async () => {
  if (serverStore.servers.length === 0) {
    await loadServers();
  }
  await startStream();
});

watch(
  [
    () => serverStore.selectedServer?.id,
    () => serverStore.loading,
    () => preferencesStore.metricsIntervalSeconds,
    isDisconnected,
  ],
  () => {
    void startStream();
  },
);

const labelClass = 'text-3xs font-semibold uppercase tracking-widest text-fg-subtle';
</script>

<template>
  <div class="space-y-5">
    <PageHeader
      title="Monitoring"
      :description="`${formatTimelineLabel(preferencesStore.metricsTimelineMinutes)} timeline · streamed every ${preferencesStore.metricsIntervalSeconds}s.`"
    >
      <template v-if="serverStore.selectedServer && !isDisconnected" #actions>
        <div class="flex items-center gap-2">
          <SegmentedControl
            v-model="timelineValue"
            :options="timelineOptions"
            aria-label="Monitoring timeline window"
          />
          <InfoDisclosure
            label="About monitoring timeline"
            short-text="Shows host telemetry across the selected rolling window. Samples persist locally for the last 1 hour."
          />
        </div>
      </template>
    </PageHeader>

    <div v-if="!serverStore.selectedServer" class="rounded-card border border-border bg-surface">
      <EmptyState
        title="No server selected"
        description="Choose a server in the top bar to stream host telemetry."
        :icon="ServerIcon"
      />
    </div>

    <ServerDisconnectedState
      v-else-if="isDisconnected"
      :server="serverStore.selectedServer"
      @connected="startStream"
    />

    <template v-else>
      <ErrorBanner v-if="error" :error="error" @retry="startStream" />

      <div v-if="!latest && !error" class="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <Skeleton v-for="n in 4" :key="n" class="h-24 w-full" />
      </div>

      <div
        v-else-if="latest"
        class="grid grid-cols-1 gap-px overflow-hidden rounded-card border border-border bg-border sm:grid-cols-2 xl:grid-cols-4"
      >
        <div class="bg-surface p-4">
          <div class="flex items-center gap-1.5">
            <span :class="labelClass">Load Average</span>
            <InfoDisclosure
              label="About load average"
              short-text="Runnable plus uninterruptible tasks over 1m, 5m, and 15m."
              long-text="Compare 1m load against host CPU core count. Values persistently above core count indicate CPU saturation or disk I/O wait."
            />
          </div>
          <p class="mt-1.5 font-mono text-2xl font-semibold tracking-tight text-fg tabular-nums">
            {{ latest.loadAvg1.toFixed(2) }}
            <span class="text-meta font-normal text-fg-subtle">
              {{ latest.loadAvg5.toFixed(2) }} / {{ latest.loadAvg15.toFixed(2) }}
            </span>
          </p>
          <p class="mt-1 text-2xs text-fg-subtle">1m / 5m / 15m</p>
        </div>
        <div class="bg-surface p-4">
          <div class="flex items-center justify-between gap-2">
            <span :class="labelClass">Disk Utilization</span>
            <span class="font-mono text-2xs text-fg-muted tabular-nums"
              >{{ diskUsedPercent }}%</span
            >
          </div>
          <p class="mt-1.5 font-mono text-2xl font-semibold tracking-tight text-fg tabular-nums">
            {{ formatBytes(latest.diskUsedBytes) }}
            <span class="text-meta font-normal text-fg-subtle">
              / {{ formatBytes(latest.diskTotalBytes) }}
            </span>
          </p>
          <div
            class="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-surface-muted"
            aria-hidden="true"
          >
            <div
              :class="['h-full rounded-full transition-[width]', diskBarToneClass]"
              :style="{ width: `${diskUsedPercent}%` }"
            />
          </div>
        </div>
        <div class="bg-surface p-4">
          <span :class="labelClass">Network I/O</span>
          <p class="mt-1.5 font-mono text-2xl font-semibold tracking-tight text-fg tabular-nums">
            {{ formatBytesPerSec(latest.networkRxBytesPerSec) }}
            <span class="text-meta font-normal text-fg-subtle">
              / {{ formatBytesPerSec(latest.networkTxBytesPerSec) }}
            </span>
          </p>
          <p class="mt-1 text-2xs text-fg-subtle">RX / TX</p>
        </div>
        <div class="bg-surface p-4">
          <div class="flex items-center justify-between gap-2">
            <div class="flex items-center gap-1.5">
              <span :class="labelClass">Agent Usage</span>
              <InfoDisclosure
                label="About hako-agent usage"
                short-text="Live hako-agent process RSS against the 50 MiB ceiling (36 MiB Go soft limit) and process CPU%."
                :long-text="
                  agentUsage
                    ? `Go soft limit ${formatBytes(agentUsage.memoryLimitBytes)} · ${agentUsage.goroutines} active goroutines.`
                    : undefined
                "
              />
            </div>
            <span v-if="agentUsage" class="font-mono text-2xs text-fg-muted tabular-nums">
              {{ formatCpuPercent(agentUsage.cpuPercent) }} CPU
            </span>
          </div>
          <p class="mt-1.5 font-mono text-2xl font-semibold tracking-tight text-fg tabular-nums">
            <template v-if="agentUsage">
              {{ formatBytes(agentUsage.rssBytes) }}
              <span class="text-meta font-normal text-fg-subtle">/ 50 MiB</span>
            </template>
            <span v-else class="text-meta font-normal text-fg-subtle">Unavailable</span>
          </p>
          <div
            class="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-surface-muted"
            aria-hidden="true"
          >
            <div
              :class="['h-full rounded-full transition-[width]', agentBarToneClass]"
              :style="{ width: `${agentRssPercent}%` }"
            />
          </div>
        </div>
      </div>

      <div class="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <ResourceLineChart
          title="Host CPU Utilization"
          :timestamps="timestamps"
          :series="cpuSeries"
          unit="%"
          :precision="1"
          :y-max="100"
          :thresholds="{ warn: 75, danger: 90 }"
          :interval-seconds="preferencesStore.metricsIntervalSeconds"
          :timeline-minutes="preferencesStore.metricsTimelineMinutes"
          :time-window="activeChartWindow"
          :gap-threshold-ms="gapThresholdMs"
          :stream-state="error ? 'error' : undefined"
        />
        <ResourceLineChart
          title="Host Memory Utilization"
          :timestamps="timestamps"
          :series="memorySeries"
          unit="%"
          :precision="1"
          :y-max="100"
          :thresholds="{ warn: 75, danger: 90 }"
          :interval-seconds="preferencesStore.metricsIntervalSeconds"
          :timeline-minutes="preferencesStore.metricsTimelineMinutes"
          :time-window="activeChartWindow"
          :gap-threshold-ms="gapThresholdMs"
          :stream-state="error ? 'error' : undefined"
        />
        <ResourceLineChart
          title="Host Network Throughput"
          :timestamps="timestamps"
          :series="networkSeries"
          unit=""
          y-axis-scale="binary-bytes"
          :value-formatter="formatBytesPerSec"
          :interval-seconds="preferencesStore.metricsIntervalSeconds"
          :timeline-minutes="preferencesStore.metricsTimelineMinutes"
          :time-window="activeChartWindow"
          :gap-threshold-ms="gapThresholdMs"
          :stream-state="error ? 'error' : undefined"
        />
        <ResourceLineChart
          title="System Load Average"
          :timestamps="timestamps"
          :series="loadSeries"
          unit=""
          :precision="2"
          :interval-seconds="preferencesStore.metricsIntervalSeconds"
          :timeline-minutes="preferencesStore.metricsTimelineMinutes"
          :time-window="activeChartWindow"
          :gap-threshold-ms="gapThresholdMs"
          :stream-state="error ? 'error' : undefined"
          info-tooltip="1-minute, 5-minute, and 15-minute VM load averages. Rising 1m above 15m flags an active CPU or I/O spike."
        />
      </div>
    </template>
  </div>
</template>
