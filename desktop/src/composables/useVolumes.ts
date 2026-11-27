import { computed, ref } from 'vue';
import { useSwrResource } from '@/composables/useSwrResource';
import { getIpcClient } from '@/services/tauri/client';
import { useContainerStore } from '@/stores/container';
import type { DockerVolume, VolumeCreateConfig, VolumePruneResult } from '@/types/ipc';
import { formatBytes } from '@/utils/formatters';

export type VolumeAttachmentFilter = 'all' | 'attached' | 'unused';

export function useVolumes(serverIdGetter: () => string | null | undefined) {
  const containerStore = useContainerStore();
  const {
    items: volumes,
    loading,
    refreshing,
    error,
    refresh: refreshVolumes,
  } = useSwrResource<DockerVolume>({
    serverIdGetter,
    readCache: (sid) => containerStore.volumesByServer[sid],
    writeCache: (sid, list) => containerStore.setVolumesForServer(sid, list),
    fetchList: (sid) => getIpcClient().volumeList(sid),
  });
  const announcement = ref('');
  const searchQuery = ref('');
  const attachmentFilter = ref<VolumeAttachmentFilter>('all');

  const attachedVolumes = computed(() => volumes.value.filter((v) => v.inUseBy.length > 0));
  const unusedVolumes = computed(() => volumes.value.filter((v) => v.inUseBy.length === 0));
  const attachedCount = computed(() => attachedVolumes.value.length);
  const unusedCount = computed(() => unusedVolumes.value.length);

  const unusedReclaimableBytes = computed(() =>
    unusedVolumes.value.reduce((acc, vol) => acc + (vol.sizeBytes ?? 0), 0),
  );

  const filteredVolumes = computed(() => {
    const q = searchQuery.value.trim().toLowerCase();
    return volumes.value.filter((vol) => {
      if (attachmentFilter.value === 'attached' && vol.inUseBy.length === 0) return false;
      if (attachmentFilter.value === 'unused' && vol.inUseBy.length > 0) return false;
      if (!q) return true;
      return (
        vol.name.toLowerCase().includes(q) ||
        vol.driver.toLowerCase().includes(q) ||
        vol.mountpoint.toLowerCase().includes(q) ||
        vol.inUseBy.some((ref) => ref.name.toLowerCase().includes(q))
      );
    });
  });

  async function createVolume(config: VolumeCreateConfig): Promise<DockerVolume> {
    const serverId = serverIdGetter();
    if (!serverId) {
      throw new Error('No server selected.');
    }
    const created = await getIpcClient().volumeCreate(serverId, config);
    await refreshVolumes();
    announcement.value = `Created volume ${created.name}.`;
    return created;
  }

  async function removeVolume(name: string, force = false): Promise<void> {
    const serverId = serverIdGetter();
    if (!serverId) return;
    await getIpcClient().volumeRemove(serverId, name, force);
    await refreshVolumes();
    announcement.value = `Removed volume ${name}.`;
  }

  async function pruneVolumes(): Promise<VolumePruneResult> {
    const serverId = serverIdGetter();
    if (!serverId) {
      return { deletedNames: [], reclaimedBytes: 0 };
    }
    const result = await getIpcClient().volumePrune(serverId);
    await refreshVolumes();
    announcement.value = `Pruned ${result.deletedNames.length} unused volume(s), reclaimed ${formatBytes(result.reclaimedBytes)}.`;
    return result;
  }

  return {
    volumes,
    filteredVolumes,
    attachedVolumes,
    unusedVolumes,
    attachedCount,
    unusedCount,
    unusedReclaimableBytes,
    loading,
    refreshing,
    error,
    announcement,
    searchQuery,
    attachmentFilter,
    refreshVolumes,
    createVolume,
    removeVolume,
    pruneVolumes,
  };
}
