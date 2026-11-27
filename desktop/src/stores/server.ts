import { computed, ref } from 'vue';
import { defineStore } from 'pinia';
import type { HostMetricsFrame, Server, ServerInfo, SshHostEntry } from '@/types/ipc';

export type OverviewScope = 'all' | 'single';

export const useServerStore = defineStore('server', () => {
  const servers = ref<Server[]>([]);
  const selectedServerId = ref<string | null>(null);
  const overviewScope = ref<OverviewScope>('all');
  const metadataByServer = ref<Record<string, ServerInfo>>({});
  const latestHostMetricsByServer = ref<Record<string, HostMetricsFrame>>({});
  const sshHosts = ref<SshHostEntry[]>([]);
  const loading = ref(false);

  const selectedServer = computed<Server | null>(() => {
    if (!selectedServerId.value) return servers.value[0] ?? null;
    return servers.value.find((s) => s.id === selectedServerId.value) ?? servers.value[0] ?? null;
  });

  const selectedServerInfo = computed<ServerInfo | null>(() => {
    const srv = selectedServer.value;
    if (!srv) return null;
    return metadataByServer.value[srv.id] ?? null;
  });

  function setServers(list: Server[]) {
    servers.value = list;
    if (!selectedServerId.value || !list.some((s) => s.id === selectedServerId.value)) {
      selectedServerId.value = list[0]?.id ?? null;
    }
  }

  function upsertServer(server: Server) {
    const idx = servers.value.findIndex((s) => s.id === server.id);
    if (idx === -1) {
      servers.value = [...servers.value, server];
    } else {
      const next = [...servers.value];
      next[idx] = server;
      servers.value = next;
    }
    if (!selectedServerId.value) {
      selectedServerId.value = server.id;
    }
  }

  function removeServer(serverId: string) {
    servers.value = servers.value.filter((s) => s.id !== serverId);
    const nextMeta = { ...metadataByServer.value };
    delete nextMeta[serverId];
    metadataByServer.value = nextMeta;
    const nextMetrics = { ...latestHostMetricsByServer.value };
    delete nextMetrics[serverId];
    latestHostMetricsByServer.value = nextMetrics;
    if (selectedServerId.value === serverId) {
      selectedServerId.value = servers.value[0]?.id ?? null;
    }
  }

  function selectServer(serverId: string | null) {
    selectedServerId.value = serverId;
  }

  function setOverviewScope(scope: OverviewScope) {
    overviewScope.value = scope;
  }

  function setServerInfo(serverId: string, info: ServerInfo) {
    metadataByServer.value = {
      ...metadataByServer.value,
      [serverId]: info,
    };
  }

  function setHostMetricsFrame(serverId: string, frame: HostMetricsFrame) {
    latestHostMetricsByServer.value = {
      ...latestHostMetricsByServer.value,
      [serverId]: frame,
    };
  }

  function setSshHosts(hosts: SshHostEntry[]) {
    sshHosts.value = hosts;
  }

  function setLoading(value: boolean) {
    loading.value = value;
  }

  return {
    servers,
    selectedServerId,
    overviewScope,
    selectedServer,
    selectedServerInfo,
    metadataByServer,
    latestHostMetricsByServer,
    sshHosts,
    loading,
    setServers,
    upsertServer,
    removeServer,
    selectServer,
    setOverviewScope,
    setServerInfo,
    setHostMetricsFrame,
    setSshHosts,
    setLoading,
  };
});
