<script setup lang="ts">
import { computed, onActivated, onMounted, onUnmounted, ref, watch } from 'vue';
import * as echarts from 'echarts/core';
import { LineChart } from 'echarts/charts';
import {
  GridComponent,
  MarkLineComponent,
  MarkPointComponent,
  TooltipComponent,
  VisualMapComponent,
} from 'echarts/components';
import { CanvasRenderer } from 'echarts/renderers';
import Badge from '@/components/ui/Badge.vue';
import InfoDisclosure from '@/components/ui/InfoDisclosure.vue';
import StatusDot from '@/components/ui/StatusDot.vue';
import { getChartThemePalette } from '@/lib/themeTokens';
import { cn } from '@/lib/utils';
import { usePreferencesStore } from '@/stores/preferences';
import {
  formatBytesPerSecAxis,
  formatChartAxisTime,
  formatTimeShort,
  formatTimelineLabel,
} from '@/utils/formatters';

echarts.use([
  LineChart,
  GridComponent,
  MarkLineComponent,
  MarkPointComponent,
  TooltipComponent,
  VisualMapComponent,
  CanvasRenderer,
]);

export interface ChartSeries {
  name: string;
  data: Array<number | null>;
  color?: string;
  lineStyleType?: 'solid' | 'dashed';
  lineWidth?: number;
}

const props = withDefaults(
  defineProps<{
    title: string;
    labels?: string[];
    timestamps?: number[];
    series: ChartSeries[];
    unit?: string;
    yMax?: number;
    yAxisScale?: 'default' | 'binary-bytes';
    precision?: number;
    heightClass?: string;
    showAverageLine?: boolean;
    streamState?: 'connecting' | 'warming' | 'live' | 'error';
    intervalSeconds?: number;
    timelineMinutes?: number;
    timelineLabel?: string;
    timeWindow?: { minMs: number; maxMs: number };
    gapThresholdMs?: number;
    thresholds?: { warn: number; danger: number };
    valueFormatter?: (v: number) => string;
    infoTooltip?: string;
  }>(),
  {
    labels: () => [],
    unit: '%',
    yAxisScale: 'default',
    heightClass: 'h-48',
    showAverageLine: true,
    intervalSeconds: 2,
  },
);

const preferencesStore = usePreferencesStore();
const chartContainerRef = ref<HTMLElement | null>(null);
const hiddenSeries = ref<Set<string>>(new Set());
const isInspecting = ref(false);
const prefersReducedMotion = ref(false);
let chartInstance: echarts.ECharts | null = null;
let resizeObserver: ResizeObserver | null = null;
let motionQuery: ReturnType<typeof window.matchMedia> | null = null;
let lastStructureKey = '';

const themeColors = computed(() => getChartThemePalette(preferencesStore.resolvedTheme));

const palette = computed(() => [
  themeColors.value.cpu,
  themeColors.value.memory,
  themeColors.value.ingress,
  themeColors.value.egress,
]);

const isTimeAxis = computed(
  () => props.timelineMinutes !== undefined && props.timestamps !== undefined,
);

const BINARY_NICE_STEPS = [
  1, 2, 4, 5, 8, 10, 16, 20, 25, 32, 40, 50, 64, 80, 100, 128, 160, 200, 256, 320, 400, 512,
];

function computeBinaryBytesAxis(maxValue: number): { max: number; interval: number } {
  const safeMax = Number.isFinite(maxValue) && maxValue > 0 ? maxValue : 4096;
  let unitBase = 1;
  while (safeMax / unitBase >= 1024 && unitBase < 1024 ** 4) {
    unitBase *= 1024;
  }
  const rawStep = safeMax / unitBase / 4;
  const step = BINARY_NICE_STEPS.find((s) => s >= rawStep) ?? Math.ceil(rawStep / 100) * 100;
  const interval = step * unitBase;
  return { interval, max: interval * 4 };
}

const effectiveAxisSpanMinutes = computed(() => {
  if (props.timeWindow && props.timeWindow.maxMs > props.timeWindow.minMs) {
    return (props.timeWindow.maxMs - props.timeWindow.minMs) / 60_000;
  }
  return props.timelineMinutes ?? 15;
});

const resolvedSeries = computed(() => {
  const decimals = props.precision ?? 1;
  return props.series.map((s, idx) => {
    const color = s.color || palette.value[idx % palette.value.length]!;
    const numericValues = s.data.filter(
      (val): val is number => typeof val === 'number' && Number.isFinite(val),
    );
    const latest = numericValues.length > 0 ? numericValues[numericValues.length - 1]! : null;
    const avg =
      numericValues.length > 0
        ? Number(
            (numericValues.reduce((sum, val) => sum + val, 0) / numericValues.length).toFixed(
              decimals,
            ),
          )
        : null;
    const peak = numericValues.length > 0 ? Math.max(...numericValues) : null;
    return {
      ...s,
      color,
      lineStyleType: s.lineStyleType ?? 'solid',
      latest,
      avg,
      peak,
      visible: !hiddenSeries.value.has(s.name),
    };
  });
});

const visibleSeries = computed(() => resolvedSeries.value.filter((s) => s.visible));

const binaryAxisBounds = computed(() => {
  if (props.yAxisScale !== 'binary-bytes' || props.yMax !== undefined) return null;
  let maxVal = 0;
  for (const s of visibleSeries.value) {
    for (const val of s.data) {
      if (typeof val === 'number' && Number.isFinite(val) && val > maxVal) {
        maxVal = val;
      }
    }
  }
  return computeBinaryBytesAxis(maxVal);
});

const primaryStats = computed(() => visibleSeries.value[0] ?? resolvedSeries.value[0] ?? null);

const sampleCount = computed(() =>
  isTimeAxis.value ? (props.timestamps?.length ?? 0) : props.labels.length,
);

const hasData = computed(
  () => sampleCount.value > 0 && visibleSeries.value.some((s) => s.latest !== null),
);

const effectiveStreamState = computed<'connecting' | 'warming' | 'live' | 'error'>(() => {
  if (props.streamState === 'error') return 'error';
  if (sampleCount.value === 0 || !hasData.value) return 'connecting';
  if (sampleCount.value === 1) return 'warming';
  return 'live';
});

const thresholdStatus = computed<{ label: string; variant: 'warning' | 'danger' } | null>(() => {
  if (!props.thresholds || primaryStats.value?.latest === null || primaryStats.value === null) {
    return null;
  }
  const value = primaryStats.value.latest;
  if (value >= props.thresholds.danger) {
    return { label: 'Critical', variant: 'danger' };
  }
  if (value >= props.thresholds.warn) {
    return { label: 'High', variant: 'warning' };
  }
  return null;
});

const lastTickLabel = computed(() => {
  if (props.labels.length > 0) {
    return props.labels[props.labels.length - 1]!;
  }
  if (props.timestamps && props.timestamps.length > 0) {
    const lastTs = props.timestamps[props.timestamps.length - 1]!;
    return formatTimeShort(new Date(lastTs).toISOString());
  }
  return '';
});

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function buildTimeSeriesPoints(
  timestamps: number[],
  values: Array<number | null>,
  gapThresholdMs: number,
): Array<[number, number | null]> {
  const points: Array<[number, number | null]> = [];
  const count = Math.min(timestamps.length, values.length);
  for (let i = 0; i < count; i += 1) {
    const ts = timestamps[i]!;
    if (i > 0 && gapThresholdMs > 0) {
      const prevTs = timestamps[i - 1]!;
      if (ts - prevTs > gapThresholdMs) {
        points.push([prevTs + 1, null]);
      }
    }
    const raw = values[i];
    points.push([ts, typeof raw === 'number' && Number.isFinite(raw) ? raw : null]);
  }
  return points;
}

function formatValue(val: number): string {
  if (props.valueFormatter) return props.valueFormatter(val);
  if (props.precision !== undefined && Number.isFinite(val)) {
    return `${val.toFixed(props.precision)}${props.unit}`;
  }
  return `${val}${props.unit}`;
}

function formatAxisLabel(val: number): string {
  if (props.yAxisScale === 'binary-bytes') return formatBytesPerSecAxis(val);
  if (props.valueFormatter) return props.valueFormatter(val);
  if (props.unit === '%') return `${val}%`;
  return String(val);
}

function toggleSeries(name: string) {
  const next = new Set(hiddenSeries.value);
  if (next.has(name)) {
    next.delete(name);
  } else if (visibleSeries.value.length > 1) {
    // Keep at least one series visible
    next.add(name);
  }
  hiddenSeries.value = next;
}

function buildOption(): echarts.EChartsCoreOption {
  const isSingle = visibleSeries.value.length === 1;
  const isWarming = effectiveStreamState.value === 'warming';
  const xLabels = isWarming ? [props.labels[0] ?? '', '', '', '', '', ''] : props.labels;
  const primaryColor = visibleSeries.value[0]?.color ?? themeColors.value.cpu;

  const thresholdLines =
    props.thresholds && isSingle
      ? [
          {
            yAxis: props.thresholds.warn,
            lineStyle: { color: themeColors.value.warning, type: 'dashed', width: 1 },
            label: {
              show: true,
              position: 'insideEndTop',
              formatter: `${props.thresholds.warn}%`,
              color: themeColors.value.warning,
              fontFamily: 'JetBrains Mono, monospace',
              fontSize: 9,
            },
          },
          {
            yAxis: props.thresholds.danger,
            lineStyle: { color: themeColors.value.danger, type: 'dashed', width: 1 },
            label: {
              show: true,
              position: 'insideEndTop',
              formatter: `${props.thresholds.danger}%`,
              color: themeColors.value.danger,
              fontFamily: 'JetBrains Mono, monospace',
              fontSize: 9,
            },
          },
        ]
      : [];

  const isTime = isTimeAxis.value;
  const gapThreshold = props.gapThresholdMs ?? Math.max(props.intervalSeconds * 3500, 15_000);

  return {
    animation:
      !prefersReducedMotion.value &&
      !preferencesStore.effectiveReducedMotion &&
      !isWarming &&
      sampleCount.value >= 2,
    animationDuration: 150,
    animationDurationUpdate: 150,
    animationEasingUpdate: 'cubicOut',
    grid: {
      containLabel: true,
      top: 14,
      right: 16,
      bottom: 8,
      left: 8,
    },
    tooltip: {
      trigger: 'axis',
      confine: true,
      backgroundColor: themeColors.value.tooltipBg,
      borderColor: themeColors.value.tooltipBorder,
      borderWidth: 1,
      padding: [8, 10],
      axisPointer: {
        type: 'line',
        lineStyle: {
          color: themeColors.value.axis,
          width: 1,
          type: 'dashed',
        },
      },
      ...(isTime
        ? {
            formatter: (params: unknown) => {
              const items = Array.isArray(params) ? params : [params];
              const first = items[0] as { value?: unknown } | undefined;
              const rawTs = Array.isArray(first?.value) ? first.value[0] : undefined;
              const header =
                typeof rawTs === 'number' ? formatTimeShort(new Date(rawTs).toISOString()) : '';
              const rows = items
                .map((item) => {
                  const entry = item as { marker?: string; seriesName?: string; value?: unknown };
                  const val = Array.isArray(entry.value) ? entry.value[1] : entry.value;
                  if (typeof val !== 'number') return '';
                  return `<div style="display:flex;align-items:center;justify-content:space-between;gap:12px;"><span>${entry.marker ?? ''}${escapeHtml(entry.seriesName ?? '')}</span><span style="font-weight:600;">${escapeHtml(formatValue(val))}</span></div>`;
                })
                .filter(Boolean)
                .join('');
              if (!rows) return '';
              return header
                ? `<div style="margin-bottom:4px;opacity:0.75;">${escapeHtml(header)}</div>${rows}`
                : rows;
            },
          }
        : {
            valueFormatter: (value: unknown) =>
              typeof value === 'number' ? formatValue(value) : String(value ?? ''),
          }),
      textStyle: {
        color: themeColors.value.tooltipText,
        fontFamily: 'JetBrains Mono, monospace',
        fontSize: 11,
      },
    },
    visualMap:
      props.thresholds && isSingle
        ? {
            show: false,
            type: 'piecewise',
            dimension: 1,
            seriesIndex: 0,
            pieces: [
              { lt: props.thresholds.warn, color: primaryColor },
              {
                gte: props.thresholds.warn,
                lt: props.thresholds.danger,
                color: themeColors.value.warning,
              },
              { gte: props.thresholds.danger, color: themeColors.value.danger },
            ],
          }
        : undefined,
    xAxis: isTime
      ? {
          type: 'time',
          min: props.timeWindow?.minMs,
          max: props.timeWindow?.maxMs,
          splitNumber: 4,
          boundaryGap: [0, 0],
          axisLine: {
            show: true,
            lineStyle: { color: themeColors.value.grid, width: 1 },
          },
          axisTick: { show: false },
          axisLabel: {
            color: themeColors.value.text,
            fontFamily: 'JetBrains Mono, monospace',
            fontSize: 10,
            margin: 8,
            hideOverlap: true,
            showMinLabel: true,
            showMaxLabel: true,
            alignMinLabel: 'left',
            alignMaxLabel: 'right',
            formatter: (value: number) =>
              formatChartAxisTime(value, effectiveAxisSpanMinutes.value),
          },
          splitLine: { show: false },
        }
      : {
          type: 'category',
          boundaryGap: false,
          data: xLabels,
          axisLine: {
            show: true,
            lineStyle: { color: themeColors.value.grid, width: 1 },
          },
          axisTick: { show: false },
          axisLabel: {
            color: themeColors.value.text,
            fontFamily: 'JetBrains Mono, monospace',
            fontSize: 10,
            margin: 8,
            hideOverlap: true,
            showMinLabel: true,
            showMaxLabel: !isWarming,
            alignMinLabel: 'left',
            alignMaxLabel: 'right',
          },
        },
    yAxis: {
      type: 'value',
      min: 0,
      max: props.yMax ?? binaryAxisBounds.value?.max,
      splitNumber: 4,
      interval: props.yMax ? props.yMax / 4 : binaryAxisBounds.value?.interval,
      axisLine: { show: false },
      axisTick: { show: false },
      splitLine: {
        lineStyle: {
          color: themeColors.value.grid,
          width: 1,
          type: 'dashed',
        },
      },
      axisLabel: {
        color: themeColors.value.text,
        fontFamily: 'JetBrains Mono, monospace',
        fontSize: 10,
        margin: 8,
        formatter: formatAxisLabel,
      },
    },
    series: visibleSeries.value.map((s, idx) => {
      let lastCoord: [number, number] | undefined;
      let lastValue: number | undefined;
      let seriesData: Array<number | null> | Array<[number, number | null]>;

      if (isTime) {
        const points = buildTimeSeriesPoints(props.timestamps ?? [], s.data, gapThreshold);
        seriesData = points;
        for (let i = points.length - 1; i >= 0; i -= 1) {
          const [ts, val] = points[i]!;
          if (typeof val === 'number') {
            lastCoord = [ts, val];
            lastValue = val;
            break;
          }
        }
      } else {
        seriesData = s.data;
        for (let i = s.data.length - 1; i >= 0; i -= 1) {
          const val = s.data[i];
          if (typeof val === 'number') {
            lastCoord = [i, val];
            lastValue = val;
            break;
          }
        }
      }

      const pointColor =
        props.thresholds && isSingle && lastValue !== undefined
          ? lastValue >= props.thresholds.danger
            ? themeColors.value.danger
            : lastValue >= props.thresholds.warn
              ? themeColors.value.warning
              : s.color
          : s.color;
      const avgLine =
        isSingle && props.showAverageLine && s.avg !== null
          ? [
              {
                yAxis: s.avg,
                lineStyle: {
                  color: themeColors.value.text,
                  opacity: 0.35,
                  type: [2, 4],
                  width: 1,
                },
                label: { show: false },
              },
            ]
          : [];
      const combinedMarkLines = [...avgLine, ...thresholdLines];

      return {
        name: s.name,
        type: 'line',
        showSymbol: sampleCount.value < 2,
        symbol: 'circle',
        symbolSize: 5,
        smooth: false,
        lineStyle: {
          width: s.lineWidth ?? (idx === 0 ? 2 : 1.75),
          color: props.thresholds && isSingle ? undefined : s.color,
          type: s.lineStyleType === 'dashed' ? [4, 3] : 'solid',
          cap: 'round',
          join: 'round',
        },
        itemStyle: {
          color: props.thresholds && isSingle ? undefined : s.color,
        },
        areaStyle: isSingle
          ? {
              color: s.color,
              opacity: 0.06,
            }
          : undefined,
        markPoint:
          lastCoord !== undefined
            ? {
                silent: true,
                symbol: 'circle',
                symbolSize: isWarming ? 9 : 7,
                itemStyle: {
                  color: pointColor,
                  borderColor: themeColors.value.tooltipBg,
                  borderWidth: 2,
                },
                label: { show: false },
                data: [{ coord: lastCoord }],
              }
            : undefined,
        markLine:
          combinedMarkLines.length > 0
            ? {
                silent: true,
                symbol: ['none', 'none'],
                data: combinedMarkLines,
              }
            : undefined,
        emphasis: {
          focus: 'series',
        },
        data: seriesData,
      };
    }),
  };
}

function renderChart() {
  if (!chartInstance) return;
  const structureKey = [
    isTimeAxis.value ? 'time' : 'category',
    visibleSeries.value.map((s) => `${s.name}:${s.lineStyleType}`).join('|'),
    props.thresholds ? `${props.thresholds.warn}-${props.thresholds.danger}` : 'none',
    effectiveStreamState.value,
    preferencesStore.resolvedTheme,
    String(props.yMax ?? 'auto'),
    props.yAxisScale,
    String(props.precision ?? 'auto'),
    props.unit,
    String(props.showAverageLine),
  ].join('::');

  const needsFullReplace = structureKey !== lastStructureKey;
  lastStructureKey = structureKey;
  chartInstance.setOption(buildOption(), { notMerge: needsFullReplace });
}

onMounted(() => {
  if (typeof window !== 'undefined' && typeof window.matchMedia === 'function') {
    motionQuery = window.matchMedia('(prefers-reduced-motion: reduce)');
    prefersReducedMotion.value = motionQuery.matches;
    motionQuery.addEventListener?.('change', handleMotionChange);
  }

  const el = chartContainerRef.value;
  if (!el) return;
  const probe = document.createElement('canvas');
  if (typeof probe.getContext !== 'function' || !probe.getContext('2d')) {
    return;
  }
  try {
    chartInstance = echarts.init(el);
    renderChart();
    if (typeof ResizeObserver !== 'undefined') {
      resizeObserver = new ResizeObserver(() => {
        if (el.clientWidth > 0 && el.clientHeight > 0) {
          chartInstance?.resize();
        }
      });
      resizeObserver.observe(el);
    }
  } catch {
    chartInstance = null;
  }
});

onActivated(() => {
  const el = chartContainerRef.value;
  if (el && el.clientWidth > 0 && el.clientHeight > 0) {
    chartInstance?.resize();
    renderChart();
  }
});

function handleMotionChange(event: { matches: boolean }) {
  prefersReducedMotion.value = event.matches;
  renderChart();
}

watch(
  [
    () => props.labels,
    () => props.timestamps,
    () => props.timelineMinutes,
    () => props.timeWindow,
    () => props.gapThresholdMs,
    () => props.series,
    () => props.thresholds,
    () => props.yMax,
    () => props.yAxisScale,
    () => props.precision,
    () => props.streamState,
    () => props.unit,
    () => props.showAverageLine,
    () => preferencesStore.resolvedTheme,
    () => preferencesStore.accent,
    () => preferencesStore.highContrast,
    () => preferencesStore.effectiveReducedMotion,
    hiddenSeries,
    prefersReducedMotion,
  ],
  () => {
    renderChart();
  },
  { deep: true },
);

onUnmounted(() => {
  motionQuery?.removeEventListener?.('change', handleMotionChange);
  motionQuery = null;
  resizeObserver?.disconnect();
  resizeObserver = null;
  chartInstance?.dispose();
  chartInstance = null;
});
</script>

<template>
  <figure class="flex flex-col rounded-card border border-border bg-surface p-4">
    <figcaption
      class="mb-3 grid grid-cols-[minmax(0,1fr)_auto] items-start gap-x-3 gap-y-2 border-b border-border pb-2.5"
    >
      <div class="col-start-1 row-start-1 flex min-w-0 flex-wrap items-center gap-2">
        <span class="text-meta font-semibold text-fg">{{ props.title }}</span>
        <InfoDisclosure
          v-if="props.infoTooltip"
          :label="`About ${props.title}`"
          :short-text="props.infoTooltip"
        />

        <StatusDot
          v-if="effectiveStreamState === 'connecting'"
          tone="accent"
          :pulse="true"
          class="shrink-0 text-3xs text-fg-subtle"
        >
          Connecting…
        </StatusDot>

        <span
          v-else-if="effectiveStreamState === 'warming'"
          class="inline-flex shrink-0 items-center gap-1.5 rounded-badge border border-border bg-surface-muted px-1.5 py-0.5 font-mono text-3xs text-fg-muted"
        >
          <span>Baseline 1/2</span>
          <progress
            class="dv-progress h-1.5 w-10"
            value="1"
            max="2"
            aria-label="Telemetry baseline progress: 1 of 2 samples"
          />
        </span>

        <StatusDot
          v-else-if="effectiveStreamState === 'error'"
          tone="danger"
          class="shrink-0 text-3xs text-danger"
        >
          Stream error
        </StatusDot>

        <span
          v-else-if="effectiveStreamState === 'live'"
          class="inline-flex shrink-0 items-center gap-1.5 rounded-badge bg-surface-muted px-1.5 py-0.5 font-mono text-3xs text-fg-subtle"
        >
          <StatusDot :tone="isInspecting ? 'neutral' : 'success'" :pulse="!isInspecting">
            <span class="inline-grid">
              <span
                :class="['col-start-1 row-start-1', isInspecting && 'invisible']"
                :aria-hidden="isInspecting ? 'true' : undefined"
              >
                Live
              </span>
              <span
                :class="['col-start-1 row-start-1', !isInspecting && 'invisible']"
                :aria-hidden="!isInspecting ? 'true' : undefined"
              >
                Inspecting
              </span>
            </span>
          </StatusDot>
          <template v-if="props.timelineLabel || props.timelineMinutes !== undefined">
            <span aria-hidden="true">·</span>
            <span>{{ props.timelineLabel ?? formatTimelineLabel(props.timelineMinutes!) }}</span>
          </template>
          <span aria-hidden="true">·</span>
          <span>{{ props.intervalSeconds }}s</span>
          <span v-if="lastTickLabel" class="hidden sm:inline">· {{ lastTickLabel }}</span>
        </span>
      </div>

      <div
        v-if="primaryStats && primaryStats.latest !== null"
        class="col-start-2 row-start-1 shrink-0 text-right"
      >
        <div v-if="resolvedSeries.length === 1" class="flex items-center justify-end gap-1.5">
          <Badge v-if="thresholdStatus" :variant="thresholdStatus.variant">
            {{ thresholdStatus.label }}
          </Badge>
          <span class="font-mono text-section font-semibold text-fg tabular-nums">
            {{ formatValue(primaryStats.latest) }}
          </span>
        </div>
        <div
          v-if="primaryStats.avg !== null && primaryStats.peak !== null"
          :class="[
            'flex items-center justify-end gap-2 font-mono text-3xs text-fg-subtle tabular-nums whitespace-nowrap',
            resolvedSeries.length === 1 ? 'mt-0.5' : 'min-h-5',
          ]"
        >
          <span v-if="resolvedSeries.length > 1" class="text-fg-muted">{{
            primaryStats.name
          }}</span>
          <span>avg {{ formatValue(primaryStats.avg) }}</span>
          <span aria-hidden="true">·</span>
          <span>peak {{ formatValue(primaryStats.peak) }}</span>
        </div>
      </div>

      <div v-if="resolvedSeries.length > 1" class="col-span-2 flex flex-wrap items-center gap-1.5">
        <button
          v-for="entry in resolvedSeries"
          :key="entry.name"
          type="button"
          :aria-pressed="entry.visible"
          :class="
            cn(
              'inline-flex items-center gap-1.5 rounded-badge border px-1.5 py-0.5 text-2xs transition-colors cursor-pointer',
              entry.visible
                ? 'border-border bg-surface-muted text-fg'
                : 'border-transparent bg-transparent text-fg-subtle opacity-60 hover:opacity-100',
            )
          "
          @click="toggleSeries(entry.name)"
        >
          <span
            class="inline-block w-3 shrink-0 border-t-2"
            :class="entry.lineStyleType === 'dashed' ? 'border-dashed' : 'border-solid'"
            :style="{ borderColor: entry.color }"
            aria-hidden="true"
          />
          <span>{{ entry.name }}</span>
          <span v-if="entry.latest !== null" class="font-mono font-medium tabular-nums">
            {{ formatValue(entry.latest) }}
          </span>
        </button>
      </div>
    </figcaption>

    <div class="relative" @mouseenter="isInspecting = true" @mouseleave="isInspecting = false">
      <div
        ref="chartContainerRef"
        role="img"
        :aria-label="`${props.title} resource chart`"
        :class="['w-full', props.heightClass]"
      />
      <div
        v-if="effectiveStreamState === 'connecting'"
        aria-hidden="true"
        class="pointer-events-none absolute inset-0 flex flex-col justify-between overflow-hidden rounded-control px-2 py-3"
      >
        <div class="w-full border-t border-dashed border-border/70" />
        <div class="w-full border-t border-dashed border-border/70" />
        <div class="w-full border-t border-dashed border-border/70" />
        <div class="w-full border-t border-dashed border-border/70" />
        <div
          class="dv-chart-sweep pointer-events-none absolute inset-y-3 left-0 w-1/3 rounded-control bg-surface-muted motion-reduce:animate-none"
        />
      </div>
    </div>
  </figure>
</template>
