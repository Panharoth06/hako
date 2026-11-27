<script setup lang="ts">
import { computed, watch } from 'vue';
import ResourceLineChart from '@/components/charts/ResourceLineChart.vue';
import ErrorBanner from '@/components/ui/ErrorBanner.vue';
import { useContainerStats } from '@/composables/useMetrics';
import { getChartThemePalette } from '@/lib/themeTokens';
import { usePreferencesStore } from '@/stores/preferences';
import { formatBytes, formatBytesPerSec, formatTimeShort } from '@/utils/formatters';

const props = defineProps<{
  serverId: string;
  containerId: string;
}>();

const preferencesStore = usePreferencesStore();
const { samplesByContainer, latestByContainer, error, start } = useContainerStats();

const chartColors = computed(() => getChartThemePalette(preferencesStore.resolvedTheme));
const samples = computed(() => samplesByContainer.value[props.containerId] ?? []);
const latest = computed(() => latestByContainer.value[props.containerId] ?? null);

const hasMemoryLimit = computed(() =>
  latest.value
    ? latest.value.memoryLimitBytes > 0
    : samples.value.some((f) => f.memoryLimitBytes > 0),
);

const labels = computed(() => samples.value.map((f) => formatTimeShort(f.timestamp)));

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

watch(
  [() => props.serverId, () => props.containerId],
  ([srvId, ctrId]) => {
    if (srvId && ctrId) {
      void start(srvId, [ctrId]);
    }
  },
  { immediate: true },
);

const labelClass = 'text-3xs font-semibold uppercase tracking-widest text-fg-subtle';
</script>

<template>
  <div class="space-y-4">
    <ErrorBanner v-if="error" :error="error" @retry="start(props.serverId, [props.containerId])" />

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
        :labels="labels"
        :series="cpuSeries"
        unit="%"
        :stream-state="error ? 'error' : undefined"
        :interval-seconds="2"
      />
      <ResourceLineChart
        title="Memory Usage"
        :labels="labels"
        :series="memSeries"
        :unit="hasMemoryLimit ? '%' : ' MiB'"
        :y-max="hasMemoryLimit ? 100 : undefined"
        :thresholds="hasMemoryLimit ? { warn: 75, danger: 90 } : undefined"
        :stream-state="error ? 'error' : undefined"
        :interval-seconds="2"
      />
      <ResourceLineChart
        title="Network Throughput"
        :labels="labels"
        :series="netSeries"
        unit=""
        y-axis-scale="binary-bytes"
        :value-formatter="formatBytesPerSec"
        :stream-state="error ? 'error' : undefined"
        :interval-seconds="2"
      />
      <ResourceLineChart
        title="Block I/O"
        :labels="labels"
        :series="blockSeries"
        unit=""
        y-axis-scale="binary-bytes"
        :value-formatter="formatBytesPerSec"
        :stream-state="error ? 'error' : undefined"
        :interval-seconds="2"
        info-tooltip="Disk read and write throughput for this container. Sustained write spikes often indicate heavy logging or database commits."
      />
    </div>
  </div>
</template>
