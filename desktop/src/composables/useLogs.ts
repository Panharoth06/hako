import { computed, getCurrentInstance, onUnmounted, ref, shallowRef } from 'vue';
import { IpcChannel } from '@/services/tauri/channel';
import { getIpcClient, toAppError } from '@/services/tauri/client';
import type { AppError, ContainerLogBatch, ContainerLogEntry } from '@/types/ipc';
import { stripAnsi } from '@/utils/ansi';

export type LogStreamFilter = 'all' | 'stdout' | 'stderr';

export function useLogs(maxLinesGetter: () => number = () => 2000) {
  const entries = shallowRef<ContainerLogEntry[]>([]);
  const droppedCount = ref(0);
  const paused = ref(false);
  const followTail = ref(true);
  const lineWrap = ref(false);
  const streamFilter = ref<LogStreamFilter>('all');
  const searchQuery = ref('');
  const error = ref<AppError | null>(null);
  const activeSessionId = ref<string | null>(null);
  const connecting = ref(false);
  const hasReceivedInitial = ref(false);

  let currentChannel: IpcChannel<ContainerLogBatch> | null = null;
  let lastTarget: { serverId: string; containerId: string } | null = null;
  let requestGen = 0;
  let disposed = false;

  const stderrCount = computed(
    () => entries.value.filter((entry) => entry.stream === 'stderr').length,
  );

  const filteredEntries = computed<ContainerLogEntry[]>(() => {
    const q = searchQuery.value.trim().toLowerCase();
    return entries.value.filter((entry) => {
      if (streamFilter.value !== 'all' && entry.stream !== streamFilter.value) {
        return false;
      }
      if (!q) return true;
      return (
        stripAnsi(entry.message).toLowerCase().includes(q) ||
        entry.timestamp.toLowerCase().includes(q)
      );
    });
  });

  function mergeEntries(incoming: ContainerLogEntry[], current: ContainerLogEntry[], cap: number) {
    const seen = new Set<string>();
    const merged: ContainerLogEntry[] = [];
    for (const item of [...incoming, ...current]) {
      const key = `${item.timestamp}\0${item.stream}\0${item.message}`;
      if (seen.has(key)) continue;
      seen.add(key);
      merged.push(item);
    }
    if (merged.length > cap) {
      return merged.slice(merged.length - cap);
    }
    return merged;
  }

  function appendBatch(batch: ContainerLogBatch) {
    hasReceivedInitial.value = true;
    connecting.value = false;
    if (paused.value) return;
    const cap = Math.max(50, maxLinesGetter());
    const combined = mergeEntries(entries.value, batch.entries, Number.MAX_SAFE_INTEGER);
    let localEvicted = 0;
    if (combined.length > cap) {
      localEvicted = combined.length - cap;
      entries.value = combined.slice(localEvicted);
    } else {
      entries.value = combined;
    }
    if (batch.droppedCount > 0 || localEvicted > 0) {
      droppedCount.value += batch.droppedCount + localEvicted;
    }
  }

  async function stop() {
    requestGen += 1;
    const sid = activeSessionId.value;
    activeSessionId.value = null;
    connecting.value = false;
    if (currentChannel) {
      currentChannel.close();
      currentChannel = null;
    }
    if (sid) {
      try {
        await getIpcClient().logsStop(sid);
      } catch {
        // Ignore cleanup errors
      }
    }
  }

  async function start(
    serverId: string | null | undefined,
    containerId: string | null | undefined,
  ) {
    await stop();
    if (disposed) return;
    entries.value = [];
    droppedCount.value = 0;
    error.value = null;
    paused.value = false;
    hasReceivedInitial.value = false;

    if (!serverId || !containerId) {
      lastTarget = null;
      connecting.value = false;
      return;
    }
    lastTarget = { serverId, containerId };
    connecting.value = true;

    const gen = ++requestGen;
    const cap = Math.max(50, maxLinesGetter());
    void getIpcClient()
      .logsHistory(serverId, containerId, cap)
      .then((persisted) => {
        if (disposed || gen !== requestGen || persisted.length === 0) return;
        entries.value = mergeEntries(persisted, entries.value, cap);
      })
      .catch(() => {
        // Ignore persisted log history hydration errors
      });

    const channel = new IpcChannel<ContainerLogBatch>();
    currentChannel = channel;
    channel.onmessage = appendBatch;

    try {
      const sid = await getIpcClient().logsStart(
        {
          serverId,
          containerId,
          tail: Math.min(200, cap),
          follow: true,
          timestamps: true,
        },
        channel,
      );
      if (disposed || gen !== requestGen || channel.isClosed) {
        channel.close();
        try {
          await getIpcClient().logsStop(sid);
        } catch {
          // Ignore cleanup errors
        }
        return;
      }
      activeSessionId.value = sid;
      connecting.value = false;
    } catch (err) {
      if (disposed || gen !== requestGen) return;
      channel.close();
      currentChannel = null;
      connecting.value = false;
      error.value = toAppError(err, serverId);
    }
  }

  async function togglePause() {
    if (paused.value) {
      paused.value = false;
      if (lastTarget && !activeSessionId.value) {
        await start(lastTarget.serverId, lastTarget.containerId);
      }
    } else {
      paused.value = true;
      await stop();
    }
  }

  function clearLogs() {
    entries.value = [];
    droppedCount.value = 0;
  }

  if (getCurrentInstance()) {
    onUnmounted(() => {
      disposed = true;
      void stop();
    });
  }

  return {
    entries,
    filteredEntries,
    stderrCount,
    droppedCount,
    paused,
    followTail,
    lineWrap,
    streamFilter,
    searchQuery,
    error,
    activeSessionId,
    connecting,
    hasReceivedInitial,
    start,
    stop,
    togglePause,
    clearLogs,
  };
}
