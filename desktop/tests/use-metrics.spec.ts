import { createPinia, setActivePinia } from 'pinia';
import { flushPromises, mount } from '@vue/test-utils';
import { defineComponent, ref } from 'vue';
import { describe, expect, it, vi } from 'vitest';

const { echartsMockState } = vi.hoisted(() => ({
  echartsMockState: {
    customInit: null as ((el: HTMLElement) => unknown) | null,
  },
}));

vi.mock('echarts/core', async (importOriginal) => {
  const actual = await importOriginal<typeof import('echarts/core')>();
  return {
    ...actual,
    init: (el: HTMLElement, ...rest: unknown[]) => {
      if (echartsMockState.customInit) {
        return echartsMockState.customInit(el);
      }
      return (actual.init as (...args: unknown[]) => unknown)(el, ...rest);
    },
  };
});

import ResourceLineChart from '@/components/charts/ResourceLineChart.vue';
import { useContainerStatsMonitor } from '@/composables/useContainerStatsMonitor';
import {
  MIN_CHART_DISPLAY_SPAN_MS,
  appendBoundedSample,
  clearHostMetricsHistory,
  getCachedContainerStats,
  isServerBackgroundStatsActive,
  useContainerStats,
  useHostMetrics,
} from '@/composables/useMetrics';
import { setIpcClient } from '@/services/tauri/client';
import { createMockIpcAdapter } from '@/services/tauri/mockAdapter';
import { useConnectionStore } from '@/stores/connection';
import { usePreferencesStore } from '@/stores/preferences';
import { useServerStore } from '@/stores/server';
import { formatBytesPerSec } from '@/utils/formatters';

describe('useMetrics & ResourceLineChart', () => {
  it('bounds ring buffer samples to maxSamples without growing unbounded', () => {
    let buffer: number[] = [];
    for (let i = 1; i <= 150; i += 1) {
      buffer = appendBoundedSample(buffer, i, 120);
    }
    expect(buffer).toHaveLength(120);
    expect(buffer[0]).toBe(31);
    expect(buffer[119]).toBe(150);
  });

  it('stops host metrics and container stats streams automatically on component unmount and caches host frame in serverStore', async () => {
    setActivePinia(createPinia());
    const mock = createMockIpcAdapter();
    const hostStopSpy = vi.spyOn(mock, 'hostMetricsStop');
    const statsStopSpy = vi.spyOn(mock, 'containerStatsStop');
    setIpcClient(mock);

    const serverStore = useServerStore();
    serverStore.upsertServer({
      id: 'srv-prod-eu-1',
      name: 'prod-eu-1',
      transportMode: 'ssh',
      host: '10.24.10.14',
      port: 22,
      sshUser: 'deploy',
      enabled: true,
      createdAt: '2026-11-01T00:00:00Z',
      updatedAt: '2026-11-01T00:00:00Z',
    });

    const Harness = defineComponent({
      setup() {
        const host = useHostMetrics(10);
        const stats = useContainerStats(10);
        void host.start('srv-prod-eu-1', 2);
        void stats.start('srv-prod-eu-1', ['a1f92c84d110']);
        return { host, stats };
      },
      template: '<div />',
    });

    const wrapper = mount(Harness);
    await flushPromises();

    expect(wrapper.vm.host.samples.value.length).toBeGreaterThan(0);
    expect(wrapper.vm.stats.samplesByContainer.value['a1f92c84d110']?.length).toBeGreaterThan(0);
    expect(serverStore.latestHostMetricsByServer['srv-prod-eu-1']).toBeDefined();

    serverStore.removeServer('srv-prod-eu-1');
    expect(serverStore.latestHostMetricsByServer['srv-prod-eu-1']).toBeUndefined();

    wrapper.unmount();
    await flushPromises();

    expect(hostStopSpy).toHaveBeenCalledTimes(1);
    expect(statsStopSpy).toHaveBeenCalledTimes(1);
  });

  it('renders ResourceLineChart connecting shimmer, warming baseline progress, live thresholds, and sub-KiB/s formatting', async () => {
    setActivePinia(createPinia());
    setIpcClient(createMockIpcAdapter());
    const prefs = usePreferencesStore();

    const wrapper = mount(ResourceLineChart, {
      props: {
        title: 'Host CPU',
        labels: [],
        series: [{ name: 'CPU', data: [] }],
        unit: '%',
        yMax: 100,
        thresholds: { warn: 75, danger: 90 },
      },
    });

    // 0-sample connecting micro-loading state (no dead "Waiting for samples" box)
    expect(wrapper.text()).toContain('Connecting…');
    expect(wrapper.text()).not.toContain('Waiting for samples');
    expect(wrapper.find('.dv-chart-sweep').exists()).toBe(true);

    // 1-sample warming baseline state with native <progress>
    await wrapper.setProps({
      labels: ['12:00:00'],
      series: [{ name: 'CPU', data: [14.2] }],
    });
    expect(wrapper.text()).toContain('Baseline 1/2');
    const progress = wrapper.find('progress');
    expect(progress.exists()).toBe(true);
    expect(progress.attributes('value')).toBe('1');
    expect(progress.attributes('max')).toBe('2');

    // >= 2 samples live state + threshold badges
    await wrapper.setProps({
      labels: ['12:00:00', '12:00:02'],
      series: [{ name: 'CPU', data: [14.2, 18.7] }],
    });
    expect(wrapper.text()).toContain('Live');
    expect(wrapper.text()).toContain('18.7%');
    expect(wrapper.text()).toContain('avg 16.4%');
    expect(wrapper.text()).toContain('peak 18.7%');

    await wrapper.setProps({
      labels: ['12:00:00', '12:00:02', '12:00:04'],
      series: [{ name: 'CPU', data: [14.2, 18.7, 92.4] }],
    });
    expect(wrapper.text()).toContain('Critical');

    await prefs.setTheme('dark');
    await flushPromises();
    expect(document.documentElement.classList.contains('dark')).toBe(true);
    wrapper.unmount();

    const netWrapper = mount(ResourceLineChart, {
      props: {
        title: 'Host Network Throughput',
        labels: ['12:00:00', '12:00:02'],
        series: [
          { name: 'RX', data: [256, 327], lineStyleType: 'solid' },
          { name: 'TX', data: [128, 192], lineStyleType: 'dashed' },
        ],
        unit: '',
        valueFormatter: formatBytesPerSec,
      },
    });
    expect(netWrapper.text()).toContain('327 B/s');
    expect(netWrapper.text()).toContain('192 B/s');

    const toggleButtons = netWrapper.findAll('figcaption button');
    expect(toggleButtons).toHaveLength(2);
    expect(toggleButtons[1]!.attributes('aria-pressed')).toBe('true');
    await toggleButtons[1]!.trigger('click');
    expect(toggleButtons[1]!.attributes('aria-pressed')).toBe('false');
    netWrapper.unmount();
  });

  it('uses incremental setOption updates and disables chart animation under prefers-reduced-motion', async () => {
    setActivePinia(createPinia());
    setIpcClient(createMockIpcAdapter());

    const origMatchMedia = window.matchMedia;
    Object.defineProperty(window, 'matchMedia', {
      writable: true,
      value: (query: string) => ({
        matches: query.includes('prefers-reduced-motion'),
        media: query,
        onchange: null,
        addListener: () => {},
        removeListener: () => {},
        addEventListener: () => {},
        removeEventListener: () => {},
        dispatchEvent: () => false,
      }),
    });

    const origGetContext = HTMLCanvasElement.prototype.getContext;
    const setOptionCalls: Array<{ option: Record<string, unknown>; opts: unknown }> = [];
    echartsMockState.customInit = () => ({
      setOption: (option: Record<string, unknown>, opts: unknown) => {
        setOptionCalls.push({ option, opts });
      },
      resize: () => {},
      dispose: () => {},
    });
    HTMLCanvasElement.prototype.getContext = (() => ({})) as typeof origGetContext;

    try {
      const wrapper = mount(ResourceLineChart, {
        props: {
          title: 'Host CPU',
          labels: ['12:00:00', '12:00:02'],
          series: [{ name: 'CPU', data: [10, 20] }],
          unit: '%',
        },
      });

      expect(setOptionCalls).toHaveLength(1);
      expect(setOptionCalls[0]!.option.animation).toBe(false);
      expect(setOptionCalls[0]!.opts).toEqual({ notMerge: true });

      await wrapper.setProps({
        labels: ['12:00:00', '12:00:02', '12:00:04'],
        series: [{ name: 'CPU', data: [10, 20, 30] }],
      });
      expect(setOptionCalls).toHaveLength(2);
      expect(setOptionCalls[1]!.opts).toEqual({ notMerge: false });

      // Resetting back to 0 samples ('connecting') must use notMerge: true to clear stale markPoint/markLine
      await wrapper.setProps({
        labels: [],
        series: [{ name: 'CPU', data: [] }],
      });
      expect(setOptionCalls).toHaveLength(3);
      expect(setOptionCalls[2]!.opts).toEqual({ notMerge: true });
      wrapper.unmount();

      // Thresholded chart aligns visualMap gte/lt boundaries and markPoint color with danger threshold
      const threshWrapper = mount(ResourceLineChart, {
        props: {
          title: 'Host CPU',
          labels: ['12:00:00', '12:00:02'],
          series: [{ name: 'CPU', data: [40, 90] }],
          unit: '%',
          thresholds: { warn: 75, danger: 90 },
        },
      });
      const lastCall = setOptionCalls[setOptionCalls.length - 1]!;
      const visualMap = lastCall.option.visualMap as {
        pieces: Array<{ lt?: number; gte?: number; color: string }>;
      };
      expect(visualMap.pieces[0]!.lt).toBe(75);
      expect(visualMap.pieces[1]!.gte).toBe(75);
      expect(visualMap.pieces[1]!.lt).toBe(90);
      expect(visualMap.pieces[2]!.gte).toBe(90);
      const series = lastCall.option.series as Array<{
        markPoint?: { itemStyle?: { color?: string } };
      }>;
      expect(series[0]?.markPoint?.itemStyle?.color).toBe('#b91c1c');
      threshWrapper.unmount();
    } finally {
      echartsMockState.customInit = null;
      HTMLCanvasElement.prototype.getContext = origGetContext;
      Object.defineProperty(window, 'matchMedia', { writable: true, value: origMatchMedia });
    }
  });

  it('stops metrics stream if component unmounts while hostMetricsStart is in flight', async () => {
    setActivePinia(createPinia());
    const mock = createMockIpcAdapter();
    let resolveStart!: (id: string) => void;
    mock.hostMetricsStart = vi.fn(
      () =>
        new Promise<string>((resolve) => {
          resolveStart = resolve;
        }),
    );
    const hostStopSpy = vi.spyOn(mock, 'hostMetricsStop');
    setIpcClient(mock);

    const Harness = defineComponent({
      setup() {
        const host = useHostMetrics(10);
        void host.start('srv-prod-eu-1', 2);
        return { host };
      },
      template: '<div />',
    });

    const wrapper = mount(Harness);
    await flushPromises();
    wrapper.unmount();

    resolveStart('host-inflight-1');
    await flushPromises();
    expect(hostStopSpy).toHaveBeenCalledWith('host-inflight-1');
  });

  it('slices host metrics dynamically by timelineMinutes, retains session history across remount, and prunes past 60m', async () => {
    setActivePinia(createPinia());
    const mock = createMockIpcAdapter();
    let capturedChannel: { emit: (frame: unknown) => void } | null = null;
    mock.hostMetricsStart = vi.fn(async (_serverId, _interval, channel) => {
      capturedChannel = channel as unknown as { emit: (frame: unknown) => void };
      return 'host-time-1';
    });
    setIpcClient(mock);

    const timelineMinutes = ref(15);
    const Harness = defineComponent({
      setup() {
        const host = useHostMetrics({ timelineMinutes });
        void host.start('srv-prod-eu-1', 2);
        return { host };
      },
      template: '<div />',
    });

    const wrapper = mount(Harness);
    await flushPromises();
    expect(capturedChannel).not.toBeNull();

    const baseMs = Date.parse('2026-11-27T12:00:00.000Z');
    const emitAtOffsetMs = (offsetMs: number, cpuPercent: number) => {
      capturedChannel!.emit({
        serverId: 'srv-prod-eu-1',
        timestamp: new Date(baseMs + offsetMs).toISOString(),
        cpuPercent,
        loadAvg1: 1.0,
        loadAvg5: 1.0,
        loadAvg15: 1.0,
        memoryUsedBytes: 1024,
        memoryTotalBytes: 2048,
        swapUsedBytes: 0,
        swapTotalBytes: 1024,
        diskUsedBytes: 1024,
        diskTotalBytes: 4096,
        networkRxBytesPerSec: 100,
        networkTxBytesPerSec: 50,
      });
    };

    emitAtOffsetMs(0, 10);
    emitAtOffsetMs(20_000, 15);
    await flushPromises();

    // < 60s elapsed: displayTimeWindow holds a 60s minimum span starting at first sample
    expect(wrapper.vm.host.displayTimeWindow.value).toEqual({
      minMs: baseMs,
      maxMs: baseMs + MIN_CHART_DISPLAY_SPAN_MS,
    });

    emitAtOffsetMs(3 * 60_000, 18);
    await flushPromises();

    // Between 60s and 15m elapsed: displayTimeWindow grows cleanly from first sample to latest
    expect(wrapper.vm.host.displayTimeWindow.value).toEqual({
      minMs: baseMs,
      maxMs: baseMs + 3 * 60_000,
    });

    emitAtOffsetMs(12 * 60_000, 20);
    emitAtOffsetMs(20 * 60_000, 30);
    await flushPromises();

    // 15m window ending at t+20m covers [t+5m, t+20m] -> 2 samples (t+12m, t+20m)
    expect(wrapper.vm.host.windowedSamples.value.map((f) => f.cpuPercent)).toEqual([20, 30]);
    expect(wrapper.vm.host.timeWindow.value).toEqual({
      minMs: baseMs + 5 * 60_000,
      maxMs: baseMs + 20 * 60_000,
    });
    expect(wrapper.vm.host.displayTimeWindow.value).toEqual(wrapper.vm.host.timeWindow.value);
    // fitTimeWindow spans the full collected sample history without clipping to timelineMinutes
    expect(wrapper.vm.host.fitTimeWindow.value).toEqual({
      minMs: baseMs,
      maxMs: baseMs + 20 * 60_000,
    });

    // Expanding to 30m reveals t+0m without restarting the stream
    timelineMinutes.value = 30;
    await flushPromises();
    expect(wrapper.vm.host.windowedSamples.value.map((f) => f.cpuPercent)).toEqual([
      10, 15, 18, 20, 30,
    ]);
    expect(mock.hostMetricsStart).toHaveBeenCalledTimes(1);

    // Emit frame at t+70m -> older than 60m retention are pruned
    emitAtOffsetMs(70 * 60_000, 40);
    await flushPromises();
    expect(wrapper.vm.host.samples.value.map((f) => f.cpuPercent)).toEqual([20, 30, 40]);

    // Unmount and remount preserves session history immediately
    wrapper.unmount();
    await flushPromises();

    timelineMinutes.value = 60;
    const remounted = mount(Harness);
    expect(remounted.vm.host.samples.value.map((f) => f.cpuPercent)).toEqual([20, 30, 40]);
    await flushPromises();
    remounted.unmount();
  });

  it('renders ResourceLineChart in time-axis mode with [min, max] bounds and gap break markers', async () => {
    setActivePinia(createPinia());
    setIpcClient(createMockIpcAdapter());

    const origGetContext = HTMLCanvasElement.prototype.getContext;
    const setOptionCalls: Array<{ option: Record<string, unknown>; opts: unknown }> = [];
    echartsMockState.customInit = () => ({
      setOption: (option: Record<string, unknown>, opts: unknown) => {
        setOptionCalls.push({ option, opts });
      },
      resize: () => {},
      dispose: () => {},
    });
    HTMLCanvasElement.prototype.getContext = (() => ({})) as typeof origGetContext;

    try {
      const t1 = Date.parse('2026-11-27T12:00:00.000Z');
      const t2 = Date.parse('2026-11-27T12:00:02.000Z');
      const t3 = Date.parse('2026-11-27T12:02:00.000Z'); // 118s gap > 15s threshold
      const timeWindow = { minMs: t3 - 15 * 60_000, maxMs: t3 };

      const wrapper = mount(ResourceLineChart, {
        props: {
          title: 'Host CPU Utilization',
          timestamps: [t1, t2, t3],
          series: [{ name: 'CPU', data: [10, 20, 30] }],
          unit: '%',
          yMax: 100,
          timelineMinutes: 15,
          timeWindow,
          gapThresholdMs: 15_000,
        },
      });

      expect(wrapper.text()).toContain('15m');
      expect(wrapper.text()).toContain('avg 20%');
      expect(wrapper.text()).toContain('peak 30%');

      const option = setOptionCalls[0]!.option;
      const xAxis = option.xAxis as { type: string; min: number; max: number };
      expect(xAxis.type).toBe('time');
      expect(xAxis.min).toBe(timeWindow.minMs);
      expect(xAxis.max).toBe(timeWindow.maxMs);

      const series = option.series as Array<{
        data: Array<[number, number | null]>;
        markPoint?: { data: Array<{ coord: [number, number] }> };
      }>;
      expect(series[0]!.data).toEqual([
        [t1, 10],
        [t2, 20],
        [t2 + 1, null],
        [t3, 30],
      ]);
      expect(series[0]!.markPoint?.data[0]?.coord).toEqual([t3, 30]);
      wrapper.unmount();
    } finally {
      echartsMockState.customInit = null;
      HTMLCanvasElement.prototype.getContext = origGetContext;
    }
  });

  it('aligns binary-bytes Y-axis intervals cleanly and formats explicit precision without header reflow', async () => {
    setActivePinia(createPinia());
    setIpcClient(createMockIpcAdapter());

    const origGetContext = HTMLCanvasElement.prototype.getContext;
    const setOptionCalls: Array<{ option: Record<string, unknown>; opts: unknown }> = [];
    echartsMockState.customInit = () => ({
      setOption: (option: Record<string, unknown>, opts: unknown) => {
        setOptionCalls.push({ option, opts });
      },
      resize: () => {},
      dispose: () => {},
    });
    HTMLCanvasElement.prototype.getContext = (() => ({})) as typeof origGetContext;

    try {
      const netWrapper = mount(ResourceLineChart, {
        props: {
          title: 'Host Network Throughput',
          labels: ['12:00:00', '12:00:02'],
          series: [
            { name: 'RX', data: [200 * 1024, 340 * 1024] },
            { name: 'TX', data: [120 * 1024, 180 * 1024] },
          ],
          unit: '',
          yAxisScale: 'binary-bytes',
          valueFormatter: formatBytesPerSec,
        },
      });

      const yAxis = setOptionCalls[0]!.option.yAxis as {
        max: number;
        interval: number;
        axisLabel: { formatter: (v: number) => string };
      };
      expect(yAxis.interval).toBe(100 * 1024);
      expect(yAxis.max).toBe(400 * 1024);
      expect(yAxis.axisLabel.formatter(100 * 1024)).toBe('100 KiB/s');
      expect(netWrapper.text()).toContain('RX');
      expect(netWrapper.text()).toContain('avg 270.0 KiB/s');
      netWrapper.unmount();

      const loadWrapper = mount(ResourceLineChart, {
        props: {
          title: 'System Load Average',
          labels: ['12:00:00', '12:00:02'],
          series: [
            { name: '1m', data: [1.0, 1.4] },
            { name: '5m', data: [1.0, 1.1] },
          ],
          unit: '',
          precision: 2,
        },
      });
      expect(loadWrapper.text()).toContain('avg 1.20');
      expect(loadWrapper.text()).toContain('peak 1.40');
      expect(loadWrapper.find('figcaption').classes()).toContain('grid');
      loadWrapper.unmount();
    } finally {
      echartsMockState.customInit = null;
      HTMLCanvasElement.prototype.getContext = origGetContext;
    }
  });

  it('hydrates up to 1 hour of persisted host metrics on fresh mount and merges with live stream', async () => {
    clearHostMetricsHistory();
    setActivePinia(createPinia());
    const mock = createMockIpcAdapter();
    const baseMs = Date.parse('2026-11-27T14:00:00.000Z');
    mock.hostMetricsHistory = vi.fn(async () => [
      {
        serverId: 'srv-persist-1',
        timestamp: new Date(baseMs).toISOString(),
        cpuPercent: 11.2,
        loadAvg1: 0.4,
        loadAvg5: 0.3,
        loadAvg15: 0.2,
        memoryUsedBytes: 1024,
        memoryTotalBytes: 4096,
        swapUsedBytes: 0,
        swapTotalBytes: 0,
        diskUsedBytes: 2048,
        diskTotalBytes: 8192,
        networkRxBytesPerSec: 100,
        networkTxBytesPerSec: 50,
      },
      {
        serverId: 'srv-persist-1',
        timestamp: new Date(baseMs + 30_000).toISOString(),
        cpuPercent: 18.4,
        loadAvg1: 0.5,
        loadAvg5: 0.4,
        loadAvg15: 0.3,
        memoryUsedBytes: 1536,
        memoryTotalBytes: 4096,
        swapUsedBytes: 0,
        swapTotalBytes: 0,
        diskUsedBytes: 2048,
        diskTotalBytes: 8192,
        networkRxBytesPerSec: 200,
        networkTxBytesPerSec: 80,
      },
    ]);
    mock.hostMetricsStart = vi.fn(async (_serverId, _interval, channel) => {
      channel.emit({
        serverId: 'srv-persist-1',
        timestamp: new Date(baseMs + 60_000).toISOString(),
        cpuPercent: 22.9,
        loadAvg1: 0.6,
        loadAvg5: 0.4,
        loadAvg15: 0.3,
        memoryUsedBytes: 2048,
        memoryTotalBytes: 4096,
        swapUsedBytes: 0,
        swapTotalBytes: 0,
        diskUsedBytes: 2048,
        diskTotalBytes: 8192,
        networkRxBytesPerSec: 300,
        networkTxBytesPerSec: 120,
      });
      return 'persist-stream-1';
    });
    setIpcClient(mock);

    const serverStore = useServerStore();
    const Harness = defineComponent({
      setup() {
        const host = useHostMetrics();
        void host.start('srv-persist-1', 2);
        return { host };
      },
      template: '<div />',
    });

    const wrapper = mount(Harness);
    await flushPromises();

    expect(mock.hostMetricsHistory).toHaveBeenCalledWith('srv-persist-1');
    expect(wrapper.vm.host.samples.value.map((f) => f.cpuPercent)).toEqual([11.2, 18.4, 22.9]);
    expect(serverStore.latestHostMetricsByServer['srv-persist-1']?.cpuPercent).toBe(22.9);

    wrapper.unmount();
    clearHostMetricsHistory('srv-persist-1');
  });

  it('retains container stats history across remounts without skipping prior hydrated samples', async () => {
    clearHostMetricsHistory();
    setActivePinia(createPinia());
    const mock = createMockIpcAdapter();
    const baseMs = Date.parse('2026-11-27T16:00:00.000Z');
    mock.containerStatsHistory = vi.fn(async () => [
      {
        containerId: 'ctr-revisit-1',
        timestamp: new Date(baseMs).toISOString(),
        cpuPercent: 5.5,
        memoryUsedBytes: 100 * 1024 * 1024,
        memoryLimitBytes: 512 * 1024 * 1024,
        networkRxBytesPerSec: 1024,
        networkTxBytesPerSec: 512,
        blockReadBytesPerSec: 0,
        blockWriteBytesPerSec: 0,
      },
    ]);
    mock.containerStatsStart = vi.fn(async (_srvId, _ids, channel) => {
      channel.emit({
        containerId: 'ctr-revisit-1',
        timestamp: new Date(baseMs + 2000).toISOString(),
        cpuPercent: 7.2,
        memoryUsedBytes: 104 * 1024 * 1024,
        memoryLimitBytes: 512 * 1024 * 1024,
        networkRxBytesPerSec: 2048,
        networkTxBytesPerSec: 1024,
        blockReadBytesPerSec: 0,
        blockWriteBytesPerSec: 0,
      });
      return 'ctr-revisit-stream-1';
    });
    setIpcClient(mock);

    const Harness = defineComponent({
      setup() {
        const stats = useContainerStats({ timelineMinutes: 1 });
        void stats.start('srv-prod-eu-1', ['ctr-revisit-1']);
        return { stats };
      },
      template: '<div />',
    });

    const first = mount(Harness);
    await flushPromises();
    expect(first.vm.stats.samplesByContainer.value['ctr-revisit-1']?.map((f) => f.cpuPercent)).toEqual(
      [5.5, 7.2],
    );
    first.unmount();
    await flushPromises();

    // Reopening the stats view restores both the prior SQLite + live samples immediately
    const second = mount(Harness);
    await flushPromises();
    expect(mock.containerStatsHistory).toHaveBeenCalledTimes(1);
    expect(
      second.vm.stats.samplesByContainer.value['ctr-revisit-1']?.map((f) => f.cpuPercent),
    ).toEqual([5.5, 7.2]);
    second.unmount();
    clearHostMetricsHistory();
  });

  it('monitors all running containers across connected servers in background and stops when preference disabled', async () => {
    clearHostMetricsHistory();
    setActivePinia(createPinia());
    const mock = createMockIpcAdapter();
    const statsStartSpy = vi.spyOn(mock, 'containerStatsStart');
    const statsStopSpy = vi.spyOn(mock, 'containerStatsStop');
    setIpcClient(mock);

    const prefs = usePreferencesStore();
    await prefs.initPreferences();
    expect(prefs.backgroundContainerStats).toBe(true);

    const connectionStore = useConnectionStore();
    connectionStore.setStatus('srv-prod-eu-1', 'CONNECTED');

    const Harness = defineComponent({
      setup() {
        useContainerStatsMonitor();
        return {};
      },
      template: '<div />',
    });

    const wrapper = mount(Harness);
    await flushPromises();

    expect(isServerBackgroundStatsActive('srv-prod-eu-1')).toBe(true);
    expect(statsStartSpy).toHaveBeenCalledTimes(1);
    const cached = getCachedContainerStats(
      'srv-prod-eu-1',
      'a1f92c84d110e8a2c3d4e5f6a7b8c9d0e1f2a3b4c5d6e7f8a9b0c1d2e3f4a5b6',
    );
    expect(cached.length).toBeGreaterThan(0);

    // Disabling backgroundContainerStats cleanly tears down active background streams
    await prefs.updatePreferences({ backgroundContainerStats: false });
    await flushPromises();
    expect(isServerBackgroundStatsActive('srv-prod-eu-1')).toBe(false);
    expect(statsStopSpy).toHaveBeenCalled();

    wrapper.unmount();
    clearHostMetricsHistory();
  });
});
