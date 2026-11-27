import {
  computed,
  getCurrentInstance,
  onUnmounted,
  ref,
  shallowRef,
  toValue,
  type MaybeRefOrGetter,
} from 'vue';
import { IpcChannel } from '@/services/tauri/channel';
import { getIpcClient, toAppError } from '@/services/tauri/client';
import { useServerStore } from '@/stores/server';
import type { AppError, ContainerStatsFrame, HostMetricsFrame } from '@/types/ipc';

export const DEFAULT_MAX_METRIC_SAMPLES = 120;
export const MAX_HOST_METRICS_RETENTION_MS = 60 * 60 * 1000;
export const MAX_HOST_METRICS_BUFFER_SAMPLES = 3600;
export const MIN_CHART_DISPLAY_SPAN_MS = 60_000;

export interface HostMetricsOptions {
  maxSamples?: number;
  timelineMinutes?: MaybeRefOrGetter<number>;
}

const hostHistoryByServer = new Map<string, HostMetricsFrame[]>();

export function clearHostMetricsHistory(serverId?: string): void {
  if (serverId) {
    hostHistoryByServer.delete(serverId);
    return;
  }
  hostHistoryByServer.clear();
}

export function appendBoundedSample<T>(buffer: T[], item: T, maxSamples: number): T[] {
  const next =
    buffer.length >= maxSamples ? buffer.slice(buffer.length - maxSamples + 1) : [...buffer];
  next.push(item);
  return next;
}

function appendHostMetricsFrame(
  serverId: string,
  frame: HostMetricsFrame,
  maxSamples: number,
): HostMetricsFrame[] {
  const existing = hostHistoryByServer.get(serverId) ?? [];
  const frameTs = Date.parse(frame.timestamp);
  const latestTs = Number.isFinite(frameTs) ? frameTs : Date.now();
  const cutoffTs = latestTs - MAX_HOST_METRICS_RETENTION_MS;

  const retained = existing.filter((item) => {
    const ts = Date.parse(item.timestamp);
    return !Number.isFinite(ts) || ts >= cutoffTs;
  });
  const next = appendBoundedSample(retained, frame, maxSamples);
  hostHistoryByServer.set(serverId, next);
  return next;
}

export function useHostMetrics(optionsOrMaxSamples: number | HostMetricsOptions = {}) {
  const options: HostMetricsOptions =
    typeof optionsOrMaxSamples === 'number'
      ? { maxSamples: optionsOrMaxSamples }
      : optionsOrMaxSamples;
  const maxSamples = options.maxSamples ?? MAX_HOST_METRICS_BUFFER_SAMPLES;
  const timelineSource = options.timelineMinutes;

  const serverStore = useServerStore();
  const samples = shallowRef<HostMetricsFrame[]>([]);
  const latest = shallowRef<HostMetricsFrame | null>(null);
  const error = ref<AppError | null>(null);
  const active = ref(false);

  const resolvedTimelineMinutes = computed<number | null>(() => {
    if (timelineSource === undefined) return null;
    const raw = toValue(timelineSource);
    return Number.isFinite(raw) && raw > 0 ? raw : 15;
  });

  const timeWindow = computed<{ minMs: number; maxMs: number } | null>(() => {
    const minutes = resolvedTimelineMinutes.value;
    if (minutes === null || samples.value.length === 0) return null;
    const last = samples.value[samples.value.length - 1]!;
    const parsedLast = Date.parse(last.timestamp);
    const maxMs = Number.isFinite(parsedLast) ? parsedLast : Date.now();
    return {
      minMs: maxMs - minutes * 60_000,
      maxMs,
    };
  });

  const windowedSamples = computed<HostMetricsFrame[]>(() => {
    const window = timeWindow.value;
    if (!window) return samples.value;
    return samples.value.filter((frame) => {
      const ts = Date.parse(frame.timestamp);
      return Number.isFinite(ts) && ts >= window.minMs && ts <= window.maxMs;
    });
  });

  const displayTimeWindow = computed<{ minMs: number; maxMs: number } | null>(() => {
    const window = timeWindow.value;
    if (!window || samples.value.length === 0) return window;

    const sessionFirst = samples.value[0]!;
    const parsedFirst = Date.parse(sessionFirst.timestamp);
    const sessionFirstMs = Number.isFinite(parsedFirst) ? parsedFirst : window.minMs;
    const windowSpanMs = window.maxMs - window.minMs;
    const minDisplaySpanMs = Math.min(windowSpanMs, MIN_CHART_DISPLAY_SPAN_MS);
    const sessionElapsedMs = Math.max(0, window.maxMs - sessionFirstMs);

    if (sessionElapsedMs >= windowSpanMs) {
      return window;
    }
    if (sessionElapsedMs < minDisplaySpanMs) {
      return { minMs: sessionFirstMs, maxMs: sessionFirstMs + minDisplaySpanMs };
    }
    return { minMs: sessionFirstMs, maxMs: window.maxMs };
  });

  let currentSessionId: string | null = null;
  let currentChannel: IpcChannel<HostMetricsFrame> | null = null;
  let requestGen = 0;
  let disposed = false;

  async function stop() {
    requestGen += 1;
    const sid = currentSessionId;
    currentSessionId = null;
    active.value = false;
    if (currentChannel) {
      currentChannel.close();
      currentChannel = null;
    }
    if (sid) {
      try {
        await getIpcClient().hostMetricsStop(sid);
      } catch {
        // Ignore cleanup errors
      }
    }
  }

  async function start(serverId: string | null | undefined, intervalSeconds = 2) {
    error.value = null;
    if (!serverId) {
      await stop();
      if (disposed) return;
      samples.value = [];
      latest.value = null;
      return;
    }

    const cached = hostHistoryByServer.get(serverId) ?? [];
    samples.value = cached;
    latest.value = cached.length > 0 ? cached[cached.length - 1]! : null;

    await stop();
    if (disposed) return;

    const gen = ++requestGen;
    const channel = new IpcChannel<HostMetricsFrame>();
    currentChannel = channel;
    channel.onmessage = (frame) => {
      const next = appendHostMetricsFrame(serverId, frame, maxSamples);
      latest.value = frame;
      samples.value = next;
      serverStore.setHostMetricsFrame(serverId, frame);
    };

    try {
      active.value = true;
      const sid = await getIpcClient().hostMetricsStart(serverId, intervalSeconds, channel);
      if (disposed || gen !== requestGen || channel.isClosed) {
        channel.close();
        try {
          await getIpcClient().hostMetricsStop(sid);
        } catch {
          // Ignore cleanup errors
        }
        return;
      }
      currentSessionId = sid;
    } catch (err) {
      if (disposed || gen !== requestGen) return;
      active.value = false;
      channel.close();
      currentChannel = null;
      error.value = toAppError(err, serverId);
    }
  }

  if (getCurrentInstance()) {
    onUnmounted(() => {
      disposed = true;
      void stop();
    });
  }

  return {
    samples,
    windowedSamples,
    timeWindow,
    displayTimeWindow,
    latest,
    error,
    active,
    start,
    stop,
  };
}

export function useContainerStats(maxSamples = DEFAULT_MAX_METRIC_SAMPLES) {
  const samplesByContainer = shallowRef<Record<string, ContainerStatsFrame[]>>({});
  const latestByContainer = shallowRef<Record<string, ContainerStatsFrame>>({});
  const error = ref<AppError | null>(null);
  const active = ref(false);

  let currentSessionId: string | null = null;
  let currentChannel: IpcChannel<ContainerStatsFrame> | null = null;
  let requestGen = 0;
  let disposed = false;

  async function stop() {
    requestGen += 1;
    const sid = currentSessionId;
    currentSessionId = null;
    active.value = false;
    if (currentChannel) {
      currentChannel.close();
      currentChannel = null;
    }
    if (sid) {
      try {
        await getIpcClient().containerStatsStop(sid);
      } catch {
        // Ignore cleanup errors
      }
    }
  }

  async function start(serverId: string | null | undefined, containerIds: string[]) {
    await stop();
    if (disposed) return;
    samplesByContainer.value = {};
    latestByContainer.value = {};
    error.value = null;
    if (!serverId || containerIds.length === 0) return;

    const gen = ++requestGen;
    const channel = new IpcChannel<ContainerStatsFrame>();
    currentChannel = channel;
    channel.onmessage = (frame) => {
      const existing = samplesByContainer.value[frame.containerId] ?? [];
      samplesByContainer.value = {
        ...samplesByContainer.value,
        [frame.containerId]: appendBoundedSample(existing, frame, maxSamples),
      };
      latestByContainer.value = {
        ...latestByContainer.value,
        [frame.containerId]: frame,
      };
    };

    try {
      active.value = true;
      const sid = await getIpcClient().containerStatsStart(serverId, containerIds, channel);
      if (disposed || gen !== requestGen || channel.isClosed) {
        channel.close();
        try {
          await getIpcClient().containerStatsStop(sid);
        } catch {
          // Ignore cleanup errors
        }
        return;
      }
      currentSessionId = sid;
    } catch (err) {
      if (disposed || gen !== requestGen) return;
      active.value = false;
      channel.close();
      currentChannel = null;
      error.value = toAppError(err, serverId);
    }
  }

  if (getCurrentInstance()) {
    onUnmounted(() => {
      disposed = true;
      void stop();
    });
  }

  return {
    samplesByContainer,
    latestByContainer,
    error,
    active,
    start,
    stop,
  };
}
