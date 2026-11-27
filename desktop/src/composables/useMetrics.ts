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

export interface ContainerStatsOptions {
  maxSamples?: number;
  timelineMinutes?: MaybeRefOrGetter<number>;
}

const hostHistoryByServer = new Map<string, HostMetricsFrame[]>();
const hydratedHostHistoryServers = new Set<string>();

const containerStatsHistoryByKey = new Map<string, ContainerStatsFrame[]>();
const hydratedStatsKeys = new Set<string>();
const containerStatsRevision = ref(0);
const latestContainerStatsByServer = shallowRef<
  Record<string, Record<string, ContainerStatsFrame>>
>({});
const backgroundMonitoredServers = ref<Set<string>>(new Set());

function statsCacheKey(serverId: string, containerId: string): string {
  return `${serverId}:${containerId}`;
}

export function setServerBackgroundStatsActive(serverId: string, active: boolean): void {
  const next = new Set(backgroundMonitoredServers.value);
  if (active) {
    next.add(serverId);
  } else {
    next.delete(serverId);
  }
  backgroundMonitoredServers.value = next;
}

export function isServerBackgroundStatsActive(serverId: string): boolean {
  return backgroundMonitoredServers.value.has(serverId);
}

export function recordContainerStatsFrame(
  serverId: string,
  frame: ContainerStatsFrame,
  maxSamples = MAX_HOST_METRICS_BUFFER_SAMPLES,
): ContainerStatsFrame[] {
  const key = statsCacheKey(serverId, frame.containerId);
  const next = appendTimedFrame(containerStatsHistoryByKey.get(key) ?? [], frame, maxSamples);
  containerStatsHistoryByKey.set(key, next);
  const prevServerLatest = latestContainerStatsByServer.value[serverId] ?? {};
  latestContainerStatsByServer.value = {
    ...latestContainerStatsByServer.value,
    [serverId]: {
      ...prevServerLatest,
      [frame.containerId]: frame,
    },
  };
  containerStatsRevision.value += 1;
  return next;
}

function mergeContainerStatsCache(
  serverId: string,
  containerId: string,
  persisted: ContainerStatsFrame[],
  maxSamples = MAX_HOST_METRICS_BUFFER_SAMPLES,
): ContainerStatsFrame[] {
  const key = statsCacheKey(serverId, containerId);
  const merged = mergeTimedFrames(persisted, containerStatsHistoryByKey.get(key) ?? [], maxSamples);
  containerStatsHistoryByKey.set(key, merged);
  const newest = merged.length > 0 ? merged[merged.length - 1]! : null;
  if (newest) {
    const prevServerLatest = latestContainerStatsByServer.value[serverId] ?? {};
    latestContainerStatsByServer.value = {
      ...latestContainerStatsByServer.value,
      [serverId]: {
        ...prevServerLatest,
        [containerId]: newest,
      },
    };
  }
  containerStatsRevision.value += 1;
  return merged;
}

export async function hydrateContainerStatsHistory(
  serverId: string,
  containerId: string,
  maxSamples = MAX_HOST_METRICS_BUFFER_SAMPLES,
): Promise<ContainerStatsFrame[]> {
  const key = statsCacheKey(serverId, containerId);
  if (hydratedStatsKeys.has(key)) {
    return containerStatsHistoryByKey.get(key) ?? [];
  }
  hydratedStatsKeys.add(key);
  try {
    const persisted = await getIpcClient().containerStatsHistory(serverId, containerId);
    if (persisted.length === 0) {
      return containerStatsHistoryByKey.get(key) ?? [];
    }
    return mergeContainerStatsCache(serverId, containerId, persisted, maxSamples);
  } catch (err) {
    hydratedStatsKeys.delete(key);
    throw err;
  }
}

export function getCachedContainerStats(
  serverId: string,
  containerId: string,
): ContainerStatsFrame[] {
  void containerStatsRevision.value;
  return containerStatsHistoryByKey.get(statsCacheKey(serverId, containerId)) ?? [];
}

export function getLatestContainerStatsMap(
  serverId: string,
): Record<string, ContainerStatsFrame> {
  return latestContainerStatsByServer.value[serverId] ?? {};
}

export function getAllLatestContainerStatsByServer(): Record<
  string,
  Record<string, ContainerStatsFrame>
> {
  return latestContainerStatsByServer.value;
}

export function clearHostMetricsHistory(serverId?: string): void {
  if (serverId) {
    hostHistoryByServer.delete(serverId);
    hydratedHostHistoryServers.delete(serverId);
    const prefix = `${serverId}:`;
    for (const key of hydratedStatsKeys) {
      if (key.startsWith(prefix)) hydratedStatsKeys.delete(key);
    }
    for (const key of containerStatsHistoryByKey.keys()) {
      if (key.startsWith(prefix)) containerStatsHistoryByKey.delete(key);
    }
    const nextLatest = { ...latestContainerStatsByServer.value };
    delete nextLatest[serverId];
    latestContainerStatsByServer.value = nextLatest;
    setServerBackgroundStatsActive(serverId, false);
    containerStatsRevision.value += 1;
    return;
  }
  hostHistoryByServer.clear();
  hydratedHostHistoryServers.clear();
  hydratedStatsKeys.clear();
  containerStatsHistoryByKey.clear();
  latestContainerStatsByServer.value = {};
  backgroundMonitoredServers.value = new Set();
  containerStatsRevision.value += 1;
}

export function appendBoundedSample<T>(buffer: T[], item: T, maxSamples: number): T[] {
  const next =
    buffer.length >= maxSamples ? buffer.slice(buffer.length - maxSamples + 1) : [...buffer];
  next.push(item);
  return next;
}

function appendTimedFrame<T extends { timestamp: string }>(
  existing: T[],
  frame: T,
  maxSamples: number,
): T[] {
  const frameTs = Date.parse(frame.timestamp);
  const latestTs = Number.isFinite(frameTs) ? frameTs : Date.now();
  const cutoffTs = latestTs - MAX_HOST_METRICS_RETENTION_MS;

  const retained = existing.filter((item) => {
    const ts = Date.parse(item.timestamp);
    return !Number.isFinite(ts) || ts >= cutoffTs;
  });
  return appendBoundedSample(retained, frame, maxSamples);
}

function mergeTimedFrames<T extends { timestamp: string }>(
  persisted: T[],
  current: T[],
  maxSamples: number,
): T[] {
  const byTimestamp = new Map<string, T>();
  for (const frame of persisted) {
    byTimestamp.set(frame.timestamp, frame);
  }
  for (const frame of current) {
    byTimestamp.set(frame.timestamp, frame);
  }
  const combined = Array.from(byTimestamp.values()).sort((a, b) => {
    const ta = Date.parse(a.timestamp);
    const tb = Date.parse(b.timestamp);
    return (Number.isFinite(ta) ? ta : 0) - (Number.isFinite(tb) ? tb : 0);
  });
  const lastFrame = combined[combined.length - 1];
  const parsedLast = lastFrame ? Date.parse(lastFrame.timestamp) : NaN;
  const latestTs = Number.isFinite(parsedLast) ? parsedLast : Date.now();
  const cutoffTs = latestTs - MAX_HOST_METRICS_RETENTION_MS;
  const retained = combined.filter((item) => {
    const ts = Date.parse(item.timestamp);
    return !Number.isFinite(ts) || ts >= cutoffTs;
  });
  return retained.length > maxSamples ? retained.slice(retained.length - maxSamples) : retained;
}

function computeTimeWindow<T extends { timestamp: string }>(
  frames: T[],
  minutes: number | null,
): { minMs: number; maxMs: number } | null {
  if (minutes === null || frames.length === 0) return null;
  const last = frames[frames.length - 1]!;
  const parsedLast = Date.parse(last.timestamp);
  const maxMs = Number.isFinite(parsedLast) ? parsedLast : Date.now();
  return {
    minMs: maxMs - minutes * 60_000,
    maxMs,
  };
}

function sliceWindowedFrames<T extends { timestamp: string }>(
  frames: T[],
  window: { minMs: number; maxMs: number } | null,
): T[] {
  if (!window) return frames;
  return frames.filter((frame) => {
    const ts = Date.parse(frame.timestamp);
    return Number.isFinite(ts) && ts >= window.minMs && ts <= window.maxMs;
  });
}

function appendHostMetricsFrame(
  serverId: string,
  frame: HostMetricsFrame,
  maxSamples: number,
): HostMetricsFrame[] {
  const next = appendTimedFrame(hostHistoryByServer.get(serverId) ?? [], frame, maxSamples);
  hostHistoryByServer.set(serverId, next);
  return next;
}

function mergeHostMetricsHistory(
  serverId: string,
  persisted: HostMetricsFrame[],
  maxSamples: number,
): HostMetricsFrame[] {
  const bounded = mergeTimedFrames(persisted, hostHistoryByServer.get(serverId) ?? [], maxSamples);
  hostHistoryByServer.set(serverId, bounded);
  return bounded;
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
    return Number.isFinite(raw) && raw > 0 ? raw : 1;
  });

  const timeWindow = computed<{ minMs: number; maxMs: number } | null>(() =>
    computeTimeWindow(samples.value, resolvedTimelineMinutes.value),
  );

  const windowedSamples = computed<HostMetricsFrame[]>(() =>
    sliceWindowedFrames(samples.value, timeWindow.value),
  );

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

  const fitTimeWindow = computed<{ minMs: number; maxMs: number } | null>(() => {
    if (samples.value.length === 0) return null;
    const first = samples.value[0]!;
    const last = samples.value[samples.value.length - 1]!;
    const parsedFirst = Date.parse(first.timestamp);
    const parsedLast = Date.parse(last.timestamp);
    const minMs = Number.isFinite(parsedFirst) ? parsedFirst : Date.now();
    const lastMs = Number.isFinite(parsedLast) ? parsedLast : minMs;
    return {
      minMs,
      maxMs: Math.max(lastMs, minMs + MIN_CHART_DISPLAY_SPAN_MS),
    };
  });

  let currentSessionId: string | null = null;
  let currentChannel: IpcChannel<HostMetricsFrame> | null = null;
  let activeServerId: string | null = null;
  let activeIntervalSeconds: number | null = null;
  let inFlightTarget: { serverId: string; intervalSeconds: number } | null = null;
  let requestGen = 0;
  let disposed = false;

  async function stop() {
    requestGen += 1;
    inFlightTarget = null;
    const sid = currentSessionId;
    currentSessionId = null;
    activeServerId = null;
    activeIntervalSeconds = null;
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
    if (
      serverId &&
      error.value === null &&
      ((active.value &&
        activeServerId === serverId &&
        activeIntervalSeconds === intervalSeconds) ||
        (inFlightTarget?.serverId === serverId &&
          inFlightTarget.intervalSeconds === intervalSeconds))
    ) {
      return;
    }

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

    const target = { serverId, intervalSeconds };
    const prevChannel = currentChannel;
    const prevSid = currentSessionId;
    const gen = ++requestGen;
    inFlightTarget = target;
    currentSessionId = null;
    currentChannel = null;
    activeServerId = null;
    activeIntervalSeconds = null;
    active.value = false;

    if (prevChannel) {
      prevChannel.close();
    }
    if (prevSid) {
      try {
        await getIpcClient().hostMetricsStop(prevSid);
      } catch {
        // Ignore cleanup errors
      }
    }
    if (disposed || gen !== requestGen) {
      if (inFlightTarget === target) inFlightTarget = null;
      return;
    }

    activeServerId = serverId;
    activeIntervalSeconds = intervalSeconds;

    if (!hydratedHostHistoryServers.has(serverId)) {
      hydratedHostHistoryServers.add(serverId);
      void getIpcClient()
        .hostMetricsHistory(serverId)
        .then((persisted) => {
          if (disposed || gen !== requestGen || persisted.length === 0) return;
          const merged = mergeHostMetricsHistory(serverId, persisted, maxSamples);
          samples.value = merged;
          const newest = merged.length > 0 ? merged[merged.length - 1]! : null;
          latest.value = newest;
          if (newest) {
            serverStore.setHostMetricsFrame(serverId, newest);
          }
        })
        .catch(() => {
          hydratedHostHistoryServers.delete(serverId);
        });
    }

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
        if (inFlightTarget === target) inFlightTarget = null;
        channel.close();
        try {
          await getIpcClient().hostMetricsStop(sid);
        } catch {
          // Ignore cleanup errors
        }
        return;
      }
      currentSessionId = sid;
      if (inFlightTarget === target) inFlightTarget = null;
    } catch (err) {
      if (inFlightTarget === target) inFlightTarget = null;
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
    fitTimeWindow,
    latest,
    error,
    active,
    start,
    stop,
  };
}

export function useContainerStats(optionsOrMaxSamples: number | ContainerStatsOptions = {}) {
  const options: ContainerStatsOptions =
    typeof optionsOrMaxSamples === 'number'
      ? { maxSamples: optionsOrMaxSamples }
      : optionsOrMaxSamples;
  const timelineSource = options.timelineMinutes;
  const maxSamples =
    options.maxSamples ??
    (timelineSource !== undefined ? MAX_HOST_METRICS_BUFFER_SAMPLES : DEFAULT_MAX_METRIC_SAMPLES);

  const samplesByContainer = shallowRef<Record<string, ContainerStatsFrame[]>>({});
  const latestByContainer = shallowRef<Record<string, ContainerStatsFrame>>({});
  const error = ref<AppError | null>(null);
  const active = ref(false);

  const resolvedTimelineMinutes = computed<number | null>(() => {
    if (timelineSource === undefined) return null;
    const raw = toValue(timelineSource);
    return Number.isFinite(raw) && raw > 0 ? raw : 1;
  });

  const timeWindowByContainer = computed<Record<string, { minMs: number; maxMs: number } | null>>(
    () => {
      const minutes = resolvedTimelineMinutes.value;
      const result: Record<string, { minMs: number; maxMs: number } | null> = {};
      for (const [cid, list] of Object.entries(samplesByContainer.value)) {
        result[cid] = computeTimeWindow(list, minutes);
      }
      return result;
    },
  );

  const windowedSamplesByContainer = computed<Record<string, ContainerStatsFrame[]>>(() => {
    const minutes = resolvedTimelineMinutes.value;
    if (minutes === null) return samplesByContainer.value;
    const result: Record<string, ContainerStatsFrame[]> = {};
    for (const [cid, list] of Object.entries(samplesByContainer.value)) {
      result[cid] = sliceWindowedFrames(list, timeWindowByContainer.value[cid] ?? null);
    }
    return result;
  });

  let currentServerId: string | null = null;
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
    error.value = null;
    if (!serverId || containerIds.length === 0) {
      currentServerId = serverId ?? null;
      samplesByContainer.value = {};
      latestByContainer.value = {};
      return;
    }

    if (currentServerId !== serverId) {
      currentServerId = serverId;
      samplesByContainer.value = {};
      latestByContainer.value = {};
    }

    // Hydrate synchronously from the shared module-level cache first so revisits
    // never flash an empty chart even if SQLite hydration already ran earlier.
    const nextSamples: Record<string, ContainerStatsFrame[]> = {};
    const nextLatest: Record<string, ContainerStatsFrame> = {};
    for (const cid of containerIds) {
      const cached = containerStatsHistoryByKey.get(statsCacheKey(serverId, cid));
      if (cached && cached.length > 0) {
        const bounded = cached.length > maxSamples ? cached.slice(cached.length - maxSamples) : cached;
        nextSamples[cid] = bounded;
        nextLatest[cid] = bounded[bounded.length - 1]!;
      } else {
        if (samplesByContainer.value[cid]) {
          nextSamples[cid] = samplesByContainer.value[cid]!;
        }
        if (latestByContainer.value[cid]) {
          nextLatest[cid] = latestByContainer.value[cid]!;
        }
      }
    }
    samplesByContainer.value = nextSamples;
    latestByContainer.value = nextLatest;

    const gen = ++requestGen;
    if (timelineSource !== undefined) {
      for (const cid of containerIds) {
        void hydrateContainerStatsHistory(serverId, cid, maxSamples)
          .then((merged) => {
            if (disposed || gen !== requestGen || merged.length === 0) return;
            samplesByContainer.value = {
              ...samplesByContainer.value,
              [cid]: merged,
            };
            const newest = merged[merged.length - 1];
            if (newest) {
              latestByContainer.value = {
                ...latestByContainer.value,
                [cid]: newest,
              };
            }
          })
          .catch(() => {});
      }
    }

    const channel = new IpcChannel<ContainerStatsFrame>();
    currentChannel = channel;
    channel.onmessage = (frame) => {
      const stored = recordContainerStatsFrame(serverId, frame, maxSamples);
      const bounded =
        timelineSource !== undefined
          ? stored
          : appendBoundedSample(samplesByContainer.value[frame.containerId] ?? [], frame, maxSamples);
      samplesByContainer.value = {
        ...samplesByContainer.value,
        [frame.containerId]: bounded,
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
    windowedSamplesByContainer,
    timeWindowByContainer,
    error,
    active,
    start,
    stop,
  };
}

export function useSharedContainerStats(options: {
  serverId: MaybeRefOrGetter<string>;
  containerId: MaybeRefOrGetter<string>;
  timelineMinutes: MaybeRefOrGetter<number>;
  maxSamples?: number;
}) {
  const maxSamples = options.maxSamples ?? MAX_HOST_METRICS_BUFFER_SAMPLES;

  const samples = computed<ContainerStatsFrame[]>(() => {
    const sid = toValue(options.serverId);
    const cid = toValue(options.containerId);
    if (!sid || !cid) return [];
    const list = getCachedContainerStats(sid, cid);
    return list.length > maxSamples ? list.slice(list.length - maxSamples) : list;
  });

  const resolvedTimelineMinutes = computed<number>(() => {
    const raw = toValue(options.timelineMinutes);
    return Number.isFinite(raw) && raw > 0 ? raw : 1;
  });

  const timeWindow = computed<{ minMs: number; maxMs: number } | null>(() =>
    computeTimeWindow(samples.value, resolvedTimelineMinutes.value),
  );

  const windowedSamples = computed<ContainerStatsFrame[]>(() =>
    sliceWindowedFrames(samples.value, timeWindow.value),
  );

  const latest = computed<ContainerStatsFrame | null>(() => {
    const list = samples.value;
    return list.length > 0 ? list[list.length - 1]! : null;
  });

  async function hydrate() {
    const sid = toValue(options.serverId);
    const cid = toValue(options.containerId);
    if (!sid || !cid) return;
    await hydrateContainerStatsHistory(sid, cid, maxSamples);
  }

  return {
    samples,
    windowedSamples,
    timeWindow,
    latest,
    hydrate,
  };
}
