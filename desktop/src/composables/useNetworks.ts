import { computed, ref } from 'vue';
import { useSwrResource } from '@/composables/useSwrResource';
import { getIpcClient } from '@/services/tauri/client';
import { useContainerStore } from '@/stores/container';
import type { DockerNetwork, NetworkCreateConfig } from '@/types/ipc';

export type NetworkKindFilter = 'all' | 'custom' | 'system';

export function useNetworks(serverIdGetter: () => string | null | undefined) {
  const containerStore = useContainerStore();
  const {
    items: networks,
    loading,
    refreshing,
    error,
    refresh: refreshNetworks,
  } = useSwrResource<DockerNetwork>({
    serverIdGetter,
    readCache: (sid) => containerStore.networksByServer[sid],
    writeCache: (sid, list) => containerStore.setNetworksForServer(sid, list),
    fetchList: (sid) => getIpcClient().networkList(sid),
  });
  const announcement = ref('');
  const searchQuery = ref('');
  const kindFilter = ref<NetworkKindFilter>('all');

  const customNetworks = computed(() => networks.value.filter((n) => !n.isBuiltIn));
  const systemNetworks = computed(() => networks.value.filter((n) => n.isBuiltIn));
  const customCount = computed(() => customNetworks.value.length);
  const systemCount = computed(() => systemNetworks.value.length);
  const customBridgeCount = computed(
    () => customNetworks.value.filter((n) => n.driver === 'bridge').length,
  );

  const filteredNetworks = computed(() => {
    const q = searchQuery.value.trim().toLowerCase();
    return networks.value.filter((net) => {
      if (kindFilter.value === 'custom' && net.isBuiltIn) return false;
      if (kindFilter.value === 'system' && !net.isBuiltIn) return false;
      if (!q) return true;
      return (
        net.name.toLowerCase().includes(q) ||
        net.driver.toLowerCase().includes(q) ||
        (net.subnet?.toLowerCase().includes(q) ?? false) ||
        (net.gateway?.toLowerCase().includes(q) ?? false) ||
        net.containers.some((c) => c.containerName.toLowerCase().includes(q))
      );
    });
  });

  async function createNetwork(config: NetworkCreateConfig): Promise<DockerNetwork> {
    const serverId = serverIdGetter();
    if (!serverId) {
      throw new Error('No server selected.');
    }
    const created = await getIpcClient().networkCreate(serverId, config);
    await refreshNetworks();
    announcement.value = `Created network ${created.name}.`;
    return created;
  }

  async function removeNetwork(networkId: string, networkName?: string): Promise<void> {
    const serverId = serverIdGetter();
    if (!serverId) return;
    await getIpcClient().networkRemove(serverId, networkId);
    await refreshNetworks();
    announcement.value = `Removed network ${networkName ?? networkId}.`;
  }

  async function connectContainer(networkId: string, containerId: string): Promise<void> {
    const serverId = serverIdGetter();
    if (!serverId) return;
    await getIpcClient().networkConnect(serverId, networkId, containerId);
    await refreshNetworks();
    announcement.value = `Connected container to network.`;
  }

  async function disconnectContainer(networkId: string, containerId: string): Promise<void> {
    const serverId = serverIdGetter();
    if (!serverId) return;
    await getIpcClient().networkDisconnect(serverId, networkId, containerId);
    await refreshNetworks();
    announcement.value = `Disconnected container from network.`;
  }

  return {
    networks,
    filteredNetworks,
    customNetworks,
    systemNetworks,
    customCount,
    systemCount,
    customBridgeCount,
    loading,
    refreshing,
    error,
    announcement,
    searchQuery,
    kindFilter,
    refreshNetworks,
    createNetwork,
    removeNetwork,
    connectContainer,
    disconnectContainer,
  };
}
