<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import ResourceLineChart from '@/components/charts/ResourceLineChart.vue';
import ErrorBanner from '@/components/ui/ErrorBanner.vue';
import SegmentedControl, { type SegmentedOption } from '@/components/ui/SegmentedControl.vue';
import {
  isServerBackgroundStatsActive,
  useContainerStats,
  useSharedContainerStats,
} from '@/composables/useMetrics';
import { getChartThemePalette } from '@/lib/themeTokens';
import {
  MONITORING_TIMELINE_OPTIONS,
  normalizeTimelineMinutes,
  usePreferencesStore,
} from '@/stores/preferences';
import type { MonitoringTimelineMinutes } from '@/types/ipc';
import { formatBytes, formatBytesPerSec, formatTimelineLabel } from '@/utils/formatters';

const props = defineProps<{
  serverId: string;
  containerId: string;
}>();

const preferencesStore = usePreferencesStore();
const timelineMinutes = ref<MonitoringTimelineMinutes>(1);

const sharedStats = useSharedContainerStats({
  serverId: () => props.serverId,
  containerId: () => props.containerId,
  timelineMinutes: () => timelineMinutes.value,
});

const {
  windowedSamplesByContainer,
  timeWindowByContainer,
  latestByContainer,
  error,
  start,
  stop,
} = useContainerStats({
  timelineMinutes: () => timelineMinutes.value,
});

const usingSharedMonitor = computed(() => isServerBackgroundStatsActive(props.serverId));

const timelineOptions: SegmentedOption[] = MONITORING_TIMELINE_OPTIONS.map((minutes) => ({
  value: String(minutes),
  label: formatTimelineLabel(minutes),
}));

const timelineValue = computed({
  get: () => String(timelineMinutes.value),
  set: (val: string) => {
    timelineMinutes.value = normalizeTimelineMinutes(Number(val));
  },
});

const chartColors = computed(() => getChartThemePalette(preferencesStore.resolvedTheme));
const samples = computed(() =>
  usingSharedMonitor.value
    ? sharedStats.windowedSamples.value
    : (windowedSamplesByContainer.value[props.containerId] ?? []),
);
const activeTimeWindow = computed(() =>
  usingSharedMonitor.value
    ? (sharedStats.timeWindow.value ?? undefined)
    : (timeWindowByContainer.value[props.containerId] ?? undefined),
);
const latest = computed(() =>
  usingSharedMonitor.value
    ? sharedStats.latest.value
    : (latestByContainer.value[props.containerId] ?? null),
);

const hasMemoryLimit = computed(() =>
  latest.value
    ? latest.value.memoryLimitBytes > 0
    : samples.value.some((f) => f.memoryLimitBytes > 0),
);

const timestamps = computed(() =>
  samples.value.map((f) => {
    const ts = Date.parse(f.timestamp);
    return Number.isFinite(ts) ? ts : Date.now();
  }),
);

const cpuSeries = computed(() => [
  {
    name: 'CPU %',
    data: samples.value.map((f) => f.cpuPercent),
    color: chartColors.value.cpu,
  },
]);

const memSeries = computed(() => [
  hasMemoryLimit.value
    ? {
        name: 'Memory %',
        data: samples.value.map((f) =>
          f.memoryLimitBytes > 0
            ? Number(((f.memoryUsedBytes / f.memoryLimitBytes) * 100).toFixed(1))
            : 0,
        ),
        color: chartColors.value.memory,
      }
    : {
        name: 'Memory MiB',
        data: samples.value.map((f) => Number((f.memoryUsedBytes / (1024 * 1024)).toFixed(1))),
        color: chartColors.value.memory,
      },
]);

const netSeries = computed(() => [
  {
    name: 'RX',
    data: samples.value.map((f) => f.networkRxBytesPerSec),
    color: chartColors.value.ingress,
    lineStyleType: 'solid' as const,
  },
  {
    name: 'TX',
    data: samples.value.map((f) => f.networkTxBytesPerSec),
    color: chartColors.value.egress,
    lineStyleType: 'dashed' as const,
  },
]);

const blockSeries = computed(() => [
  {
    name: 'Read',
    data: samples.value.map((f) => f.blockReadBytesPerSec),
    color: chartColors.value.ingress,
    lineStyleType: 'solid' as const,
  },
  {
    name: 'Write',
    data: samples.value.map((f) => f.blockWriteBytesPerSec),
    color: chartColors.value.egress,
    lineStyleType: 'dashed' as const,
  },
]);

function syncStatsSource() {
  if (!props.serverId || !props.containerId) return;
  if (usingSharedMonitor.value) {
    void stop();
    void sharedStats.hydrate();
  } else {
    void start(props.serverId, [props.containerId]);
  }
}

watch(
  [() => props.serverId, () => props.containerId, usingSharedMonitor],
  () => {
    syncStatsSource();
  },
  { immediate: true },
);

const labelClass = 'text-3xs font-semibold uppercase tracking-widest text-fg-subtle';
</script>

<template>
  <div class="space-y-4">
    <ErrorBanner v-if="error" :error="error" @retry="syncStatsSource" />

    <div class="flex flex-wrap items-center justify-between gap-2">
      <span class="text-2xs text-fg-muted">
        {{ formatTimelineLabel(timelineMinutes) }} rolling window · sampled every 2s.
      </span>
      <SegmentedControl
        v-model="timelineValue"
        :options="timelineOptions"
        aria-label="Container statistics timeline window"
      />
    </div>

    <div
      v-if="latest"
      class="grid grid-cols-1 gap-px overflow-hidden rounded-card border border-border bg-border sm:grid-cols-3"
    >
      <div class="bg-surface p-3.5">
        <span :class="labelClass">Memory Usage</span>
        <p class="mt-1.5 font-mono text-section font-semibold text-fg tabular-nums">
          {{ formatBytes(latest.memoryUsedBytes) }}
          <span class="text-2xs font-normal text-fg-subtle">
            / {{ latest.memoryLimitBytes > 0 ? formatBytes(latest.memoryLimitBytes) : 'no limit' }}
          </span>
        </p>
      </div>
      <div class="bg-surface p-3.5">
        <span :class="labelClass">Network I/O</span>
        <p class="mt-1.5 font-mono text-section font-semibold text-fg tabular-nums">
          RX {{ formatBytesPerSec(latest.networkRxBytesPerSec) }}
          <span class="ml-1 text-2xs font-normal text-fg-subtle">
            · TX {{ formatBytesPerSec(latest.networkTxBytesPerSec) }}
          </span>
        </p>
      </div>
      <div class="bg-surface p-3.5">
        <span :class="labelClass">Block I/O</span>
        <p class="mt-1.5 font-mono text-section font-semibold text-fg tabular-nums">
          R {{ formatBytesPerSec(latest.blockReadBytesPerSec) }}
          <span class="ml-1 text-2xs font-normal text-fg-subtle">
            · W {{ formatBytesPerSec(latest.blockWriteBytesPerSec) }}
          </span>
        </p>
      </div>
    </div>

    <div class="grid grid-cols-1 gap-4 lg:grid-cols-2">
      <ResourceLineChart
        title="CPU Utilization"
        :timestamps="timestamps"
        :series="cpuSeries"
        unit="%"
        :precision="1"
        :timeline-minutes="timelineMinutes"
        :time-window="activeTimeWindow"
        :gap-threshold-ms="15_000"
        :stream-state="error ? 'error' : undefined"
        :interval-seconds="2"
      />
      <ResourceLineChart
        title="Memory Usage"
        :timestamps="timestamps"
        :series="memSeries"
        :unit="hasMemoryLimit ? '%' : ' MiB'"
        :precision="1"
        :y-max="hasMemoryLimit ? 100 : undefined"
        :thresholds="hasMemoryLimit ? { warn: 75, danger: 90 } : undefined"
        :timeline-minutes="timelineMinutes"
        :time-window="activeTimeWindow"
        :gap-threshold-ms="15_000"
        :stream-state="error ? 'error' : undefined"
        :interval-seconds="2"
      />
      <ResourceLineChart
        title="Network Throughput"
        :timestamps="timestamps"
        :series="netSeries"
        unit=""
        y-axis-scale="binary-bytes"
        :value-formatter="formatBytesPerSec"
        :timeline-minutes="timelineMinutes"
        :time-window="activeTimeWindow"
        :gap-threshold-ms="15_000"
        :stream-state="error ? 'error' : undefined"
        :interval-seconds="2"
      />
      <ResourceLineChart
        title="Block I/O"
        :timestamps="timestamps"
        :series="blockSeries"
        unit=""
        y-axis-scale="binary-bytes"
        :value-formatter="formatBytesPerSec"
        :timeline-minutes="timelineMinutes"
        :time-window="activeTimeWindow"
        :gap-threshold-ms="15_000"
        :stream-state="error ? 'error' : undefined"
        :interval-seconds="2"
        info-tooltip="Disk read and write throughput for this container. Sustained write spikes often indicate heavy logging or database commits."
      />
    </div>
  </div>
</template>
