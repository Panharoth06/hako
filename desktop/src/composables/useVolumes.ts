import { computed, ref } from 'vue';
import { getIpcClient, toAppError } from '@/services/tauri/client';
import type { AppError, DockerVolume, VolumeCreateConfig, VolumePruneResult } from '@/types/ipc';
import { formatBytes } from '@/utils/formatters';

export type VolumeAttachmentFilter = 'all' | 'attached' | 'unused';

export function useVolumes(serverIdGetter: () => string | null | undefined) {
  const volumes = ref<DockerVolume[]>([]);
  const loading = ref(false);
  const error = ref<AppError | null>(null);
  const announcement = ref('');
  const searchQuery = ref('');
  const attachmentFilter = ref<VolumeAttachmentFilter>('all');

  let refreshGen = 0;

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

  async function refreshVolumes(): Promise<void> {
    const serverId = serverIdGetter();
    const gen = ++refreshGen;
    if (!serverId) {
      volumes.value = [];
      error.value = null;
      loading.value = false;
      return;
    }
    loading.value = true;
    error.value = null;
    try {
      const list = await getIpcClient().volumeList(serverId);
      if (gen !== refreshGen) return;
      volumes.value = list;
    } catch (err) {
      if (gen !== refreshGen) return;
      error.value = toAppError(err, serverId);
      volumes.value = [];
    } finally {
      if (gen === refreshGen) {
        loading.value = false;
      }
    }
  }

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
