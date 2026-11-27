import { computed, getCurrentScope, onScopeDispose, ref } from 'vue';
import { IpcChannel } from '@/services/tauri/channel';
import { getIpcClient, toAppError } from '@/services/tauri/client';
import type { AppError, DockerImage, ImagePruneResult, ImagePullProgress } from '@/types/ipc';
import { formatBytes } from '@/utils/formatters';

export type ImageUsageFilter = 'all' | 'in-use' | 'unused';

export interface ImagePullState {
  active: boolean;
  reference: string;
  status: string;
  layerId: string;
  current: number;
  total: number;
  percent: number;
  done: boolean;
  error: AppError | null;
}

function initialPullState(): ImagePullState {
  return {
    active: false,
    reference: '',
    status: '',
    layerId: '',
    current: 0,
    total: 0,
    percent: 0,
    done: false,
    error: null,
  };
}

export function useImages(serverIdGetter: () => string | null | undefined) {
  const images = ref<DockerImage[]>([]);
  const loading = ref(false);
  const error = ref<AppError | null>(null);
  const announcement = ref('');
  const searchQuery = ref('');
  const usageFilter = ref<ImageUsageFilter>('all');
  const pullState = ref<ImagePullState>(initialPullState());

  let refreshGen = 0;
  let activePullChannel: IpcChannel<ImagePullProgress> | null = null;
  let activePullAbort: (() => void) | null = null;
  let activePullSessionId: string | null = null;

  const inUseCount = computed(() => images.value.filter((img) => img.containersCount > 0).length);
  const unusedImages = computed(() => images.value.filter((img) => img.containersCount === 0));
  const danglingImages = computed(() => unusedImages.value.filter((img) => img.dangling));

  const unusedCount = computed(() => unusedImages.value.length);
  const danglingCount = computed(() => danglingImages.value.length);

  const totalSizeBytes = computed(() => images.value.reduce((acc, img) => acc + img.sizeBytes, 0));
  const unusedBytes = computed(() =>
    unusedImages.value.reduce((acc, img) => acc + img.sizeBytes, 0),
  );
  const danglingBytes = computed(() =>
    danglingImages.value.reduce((acc, img) => acc + img.sizeBytes, 0),
  );

  const filteredImages = computed(() => {
    const q = searchQuery.value.trim().toLowerCase();
    return images.value.filter((img) => {
      if (usageFilter.value === 'in-use' && img.containersCount === 0) return false;
      if (usageFilter.value === 'unused' && img.containersCount > 0) return false;
      if (!q) return true;
      const tagsMatch = img.repoTags.some((t) => t.toLowerCase().includes(q));
      const digestsMatch = img.repoDigests.some((d) => d.toLowerCase().includes(q));
      const idMatch = img.id.toLowerCase().includes(q);
      const ctrMatch = img.containerNames.some((n) => n.toLowerCase().includes(q));
      const danglingMatch = img.dangling && ('<none>'.includes(q) || 'dangling'.includes(q));
      return tagsMatch || digestsMatch || idMatch || ctrMatch || danglingMatch;
    });
  });

  async function refreshImages(): Promise<void> {
    const serverId = serverIdGetter();
    const gen = ++refreshGen;
    if (!serverId) {
      images.value = [];
      error.value = null;
      loading.value = false;
      return;
    }
    loading.value = true;
    error.value = null;
    try {
      const list = await getIpcClient().imageList(serverId);
      if (gen !== refreshGen) return;
      images.value = list;
    } catch (err) {
      if (gen !== refreshGen) return;
      error.value = toAppError(err, serverId);
      images.value = [];
    } finally {
      if (gen === refreshGen) {
        loading.value = false;
      }
    }
  }

  function cancelPull(): void {
    const abort = activePullAbort;
    const sessionId = activePullSessionId;
    activePullAbort = null;
    activePullSessionId = null;
    if (activePullChannel) {
      activePullChannel.close();
      activePullChannel = null;
    }
    if (pullState.value.active) {
      pullState.value = {
        ...pullState.value,
        active: false,
        status: 'Pull cancelled',
      };
      announcement.value = `Cancelled pull for ${pullState.value.reference}.`;
    }
    abort?.();
    if (sessionId) {
      void getIpcClient().imagePullCancel?.(sessionId)?.catch(() => {
        // Ignore cleanup failures for already-completed pull streams
      });
    }
  }

  function resetPullState(): void {
    cancelPull();
    pullState.value = initialPullState();
  }

  async function startPull(reference: string): Promise<boolean> {
    const serverId = serverIdGetter();
    if (!serverId) return false;

    const trimmed = reference.trim();
    if (!trimmed) {
      pullState.value = {
        ...initialPullState(),
        error: {
          code: 'INVALID_REQUEST',
          message: 'Enter an image reference such as redis:7-alpine.',
          serverId,
          retryable: false,
        },
      };
      return false;
    }

    cancelPull();

    const channel = new IpcChannel<ImagePullProgress>();
    activePullChannel = channel;
    pullState.value = {
      active: true,
      reference: trimmed,
      status: `Preparing to pull ${trimmed}...`,
      layerId: '',
      current: 0,
      total: 0,
      percent: 0,
      done: false,
      error: null,
    };
    announcement.value = `Pulling image ${trimmed}...`;

    return new Promise<boolean>((resolve) => {
      let settled = false;
      const finish = (ok: boolean) => {
        if (settled) return;
        settled = true;
        if (activePullChannel === channel) {
          activePullChannel = null;
          activePullSessionId = null;
        }
        if (activePullAbort === abort) {
          activePullAbort = null;
        }
        channel.close();
        resolve(ok);
      };
      const abort = () => finish(false);
      activePullAbort = abort;

      channel.onmessage = (frame) => {
        if (settled || channel.isClosed) {
          finish(false);
          return;
        }
        if (frame.error) {
          pullState.value = {
            ...pullState.value,
            active: false,
            done: false,
            error: frame.error,
            status: frame.status || frame.error.message,
          };
          announcement.value = `Failed to pull ${trimmed}: ${frame.error.message}`;
          finish(false);
          return;
        }

        const current = frame.progressDetail?.current ?? pullState.value.current;
        const total = frame.progressDetail?.total ?? pullState.value.total;
        const percent = frame.done
          ? 100
          : total > 0
            ? Math.min(99, Math.round((current / total) * 100))
            : pullState.value.percent;

        pullState.value = {
          ...pullState.value,
          active: !frame.done,
          status: frame.status,
          layerId: frame.id ?? pullState.value.layerId,
          current,
          total,
          percent,
          done: frame.done,
        };

        if (frame.done) {
          announcement.value = `Pulled image ${trimmed}.`;
          void refreshImages().then(() => finish(true));
        }
      };

      void getIpcClient()
        .imagePull(serverId, trimmed, channel)
        .then((sessionId) => {
          if (settled || channel.isClosed || activePullChannel !== channel) {
            void getIpcClient().imagePullCancel?.(sessionId)?.catch(() => {
              // Ignore cleanup failures
            });
            return;
          }
          activePullSessionId = sessionId;
        })
        .catch((err) => {
          if (settled || channel.isClosed) {
            finish(false);
            return;
          }
          const appErr = toAppError(err, serverId);
          pullState.value = {
            ...pullState.value,
            active: false,
            done: false,
            error: appErr,
            status: appErr.message,
          };
          announcement.value = `Failed to pull ${trimmed}: ${appErr.message}`;
          finish(false);
        });
    });
  }

  async function tagImage(imageId: string, repo: string, tag: string): Promise<void> {
    const serverId = serverIdGetter();
    if (!serverId) return;
    await getIpcClient().imageTag(serverId, imageId, repo, tag);
    await refreshImages();
    announcement.value = `Tagged image as ${repo.trim()}:${tag.trim() || 'latest'}.`;
  }

  async function removeImage(imageId: string, force = false): Promise<void> {
    const serverId = serverIdGetter();
    if (!serverId) return;
    await getIpcClient().imageRemove(serverId, imageId, force);
    await refreshImages();
    announcement.value = `Removed image ${imageId.replace(/^sha256:/, '').slice(0, 12)}.`;
  }

  async function pruneImages(allUnused: boolean): Promise<ImagePruneResult> {
    const serverId = serverIdGetter();
    if (!serverId) {
      return { deletedIds: [], reclaimedBytes: 0 };
    }
    const result = await getIpcClient().imagePrune(serverId, allUnused);
    await refreshImages();
    announcement.value = `Pruned ${result.deletedIds.length} image(s), reclaimed ${formatBytes(result.reclaimedBytes)}.`;
    return result;
  }

  if (getCurrentScope()) {
    onScopeDispose(() => {
      cancelPull();
    });
  }

  return {
    images,
    filteredImages,
    loading,
    error,
    announcement,
    searchQuery,
    usageFilter,
    inUseCount,
    unusedCount,
    danglingCount,
    totalSizeBytes,
    unusedBytes,
    danglingBytes,
    pullState,
    refreshImages,
    startPull,
    cancelPull,
    resetPullState,
    tagImage,
    removeImage,
    pruneImages,
  };
}
