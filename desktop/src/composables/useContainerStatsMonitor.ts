import { onUnmounted, watch } from 'vue';
import {
  recordContainerStatsFrame,
  setServerBackgroundStatsActive,
} from '@/composables/useMetrics';
import { IpcChannel } from '@/services/tauri/channel';
import { getIpcClient } from '@/services/tauri/client';
import { useConnectionStore } from '@/stores/connection';
import { useContainerStore } from '@/stores/container';
import { usePreferencesStore } from '@/stores/preferences';
import type { Container, ContainerStatsFrame, DockerEvent } from '@/types/ipc';

const LIFECYCLE_ACTIONS = new Set([
  'start',
  'restart',
  'stop',
  'die',
  'kill',
  'pause',
  'unpause',
  'destroy',
  'create',
]);

interface ServerMonitorEntry {
  gen: number;
  activeIdsKey: string;
  statsSessionId: string | null;
  statsChannel: IpcChannel<ContainerStatsFrame> | null;
  eventsSessionId: string | null;
  eventsChannel: IpcChannel<DockerEvent> | null;
  refreshTimer: ReturnType<typeof setTimeout> | null;
}

function activeIdsFromContainers(containers: Container[]): string[] {
  return containers
    .filter((c) => c.state === 'running' || c.state === 'paused')
    .map((c) => c.id)
    .sort();
}

/**
 * Coordinates one continuous background container-stats stream per connected server
 * so Overview, Containers, and Container Detail -> Statistics share live telemetry
 * and a warm 1-hour SQLite history without tearing down streams on navigation.
 */
export function useContainerStatsMonitor() {
  const connectionStore = useConnectionStore();
  const containerStore = useContainerStore();
  const preferencesStore = usePreferencesStore();

  const monitors = new Map<string, ServerMonitorEntry>();
  let disposed = false;

  async function stopStatsSession(entry: ServerMonitorEntry) {
    const sid = entry.statsSessionId;
    const ch = entry.statsChannel;
    entry.statsSessionId = null;
    entry.statsChannel = null;
    entry.activeIdsKey = '';
    if (ch) {
      ch.close();
    }
    if (sid) {
      try {
        await getIpcClient().containerStatsStop(sid);
      } catch {
        // Ignore stream cleanup failures
      }
    }
  }

  async function stopServerMonitor(serverId: string) {
    const entry = monitors.get(serverId);
    if (!entry) return;
    monitors.delete(serverId);
    entry.gen += 1;
    if (entry.refreshTimer) {
      clearTimeout(entry.refreshTimer);
      entry.refreshTimer = null;
    }
    setServerBackgroundStatsActive(serverId, false);

    const eventsSid = entry.eventsSessionId;
    const eventsCh = entry.eventsChannel;
    entry.eventsSessionId = null;
    entry.eventsChannel = null;
    if (eventsCh) {
      eventsCh.close();
    }

    await Promise.all([
      stopStatsSession(entry),
      eventsSid
        ? getIpcClient()
            .dockerEventsStop(eventsSid)
            .catch(() => {})
        : Promise.resolve(),
    ]);
  }

  async function applyContainerIds(serverId: string, entry: ServerMonitorEntry, ids: string[]) {
    if (disposed || monitors.get(serverId) !== entry) return;
    const nextKey = ids.join(',');
    if (nextKey === entry.activeIdsKey) return;

    const gen = ++entry.gen;
    await stopStatsSession(entry);
    if (disposed || monitors.get(serverId) !== entry || gen !== entry.gen) return;

    entry.activeIdsKey = nextKey;
    if (ids.length === 0) return;

    const channel = new IpcChannel<ContainerStatsFrame>();
    entry.statsChannel = channel;
    channel.onmessage = (frame) => {
      if (disposed || monitors.get(serverId) !== entry) return;
      recordContainerStatsFrame(serverId, frame);
    };

    try {
      const sessionId = await getIpcClient().containerStatsStart(serverId, ids, channel);
      if (disposed || monitors.get(serverId) !== entry || gen !== entry.gen || channel.isClosed) {
        channel.close();
        try {
          await getIpcClient().containerStatsStop(sessionId);
        } catch {
          // Ignore cleanup errors
        }
        return;
      }
      entry.statsSessionId = sessionId;
    } catch {
      channel.close();
      if (entry.statsChannel === channel) {
        entry.statsChannel = null;
      }
      entry.activeIdsKey = '';
    }
  }

  async function refreshAndSyncServer(serverId: string) {
    const entry = monitors.get(serverId);
    if (!entry || disposed) return;
    try {
      const list = await getIpcClient().containerList(serverId);
      if (disposed || monitors.get(serverId) !== entry) return;
      containerStore.setContainersForServer(serverId, list);
      await applyContainerIds(serverId, entry, activeIdsFromContainers(list));
    } catch {
      // Keep existing state if containerList fails transiently
    }
  }

  function scheduleRefresh(serverId: string) {
    const entry = monitors.get(serverId);
    if (!entry || disposed) return;
    if (entry.refreshTimer) {
      clearTimeout(entry.refreshTimer);
    }
    entry.refreshTimer = setTimeout(() => {
      entry.refreshTimer = null;
      void refreshAndSyncServer(serverId);
    }, 350);
  }

  async function startServerMonitor(serverId: string) {
    if (disposed || monitors.has(serverId)) return;

    const entry: ServerMonitorEntry = {
      gen: 0,
      activeIdsKey: '',
      statsSessionId: null,
      statsChannel: null,
      eventsSessionId: null,
      eventsChannel: null,
      refreshTimer: null,
    };
    monitors.set(serverId, entry);
    setServerBackgroundStatsActive(serverId, true);

    const eventsChannel = new IpcChannel<DockerEvent>();
    entry.eventsChannel = eventsChannel;
    eventsChannel.onmessage = (evt) => {
      if (disposed || monitors.get(serverId) !== entry) return;
      if (evt.type === 'container' && LIFECYCLE_ACTIONS.has(evt.action)) {
        scheduleRefresh(serverId);
      }
    };

    void getIpcClient()
      .dockerEventsStart(serverId, eventsChannel)
      .then((sid) => {
        if (disposed || monitors.get(serverId) !== entry || eventsChannel.isClosed) {
          eventsChannel.close();
          void getIpcClient()
            .dockerEventsStop(sid)
            .catch(() => {});
          return;
        }
        entry.eventsSessionId = sid;
      })
      .catch(() => {
        eventsChannel.close();
      });

    const cached = containerStore.containersByServer[serverId];
    if (cached && cached.length > 0) {
      await applyContainerIds(serverId, entry, activeIdsFromContainers(cached));
    }
    await refreshAndSyncServer(serverId);
  }

  function reconcileMonitors() {
    if (disposed) return;
    const enabled = preferencesStore.backgroundContainerStats;
    const targetIds = enabled ? new Set(connectionStore.connectedServerIds) : new Set<string>();

    for (const existingId of [...monitors.keys()]) {
      if (!targetIds.has(existingId)) {
        void stopServerMonitor(existingId);
      }
    }
    for (const srvId of targetIds) {
      if (!monitors.has(srvId)) {
        void startServerMonitor(srvId);
      }
    }
  }

  watch(
    [
      () => preferencesStore.backgroundContainerStats,
      () => connectionStore.connectedServerIds.join(','),
    ],
    () => {
      reconcileMonitors();
    },
    { immediate: true },
  );

  watch(
    () =>
      Object.entries(containerStore.containersByServer)
        .map(([sid, list]) => `${sid}:${activeIdsFromContainers(list).join(',')}`)
        .sort()
        .join('|'),
    () => {
      if (disposed || !preferencesStore.backgroundContainerStats) return;
      for (const [serverId, entry] of monitors.entries()) {
        const list = containerStore.containersByServer[serverId];
        if (!list) continue;
        void applyContainerIds(serverId, entry, activeIdsFromContainers(list));
      }
    },
  );

  function stopAll() {
    for (const sid of [...monitors.keys()]) {
      void stopServerMonitor(sid);
    }
  }

  onUnmounted(() => {
    disposed = true;
    stopAll();
  });

  return {
    stopAll,
    reconcileMonitors,
  };
}
