import { ref, type Ref } from 'vue';
import { toAppError } from '@/services/tauri/client';
import type { AppError } from '@/types/ipc';

export interface SwrResourceOptions<T> {
  serverIdGetter: () => string | null | undefined;
  readCache: (serverId: string) => T[] | undefined;
  writeCache: (serverId: string, list: T[]) => void;
  fetchList: (serverId: string) => Promise<T[]>;
}

/**
 * Shared stale-while-revalidate (SWR) loader for per-server Docker resource lists.
 * Shows cached items immediately when available while refreshing in the background.
 */
export function useSwrResource<T>(options: SwrResourceOptions<T>): {
  items: Ref<T[]>;
  loading: Ref<boolean>;
  refreshing: Ref<boolean>;
  error: Ref<AppError | null>;
  refresh: () => Promise<void>;
} {
  const initialServerId = options.serverIdGetter();
  const initialCached = initialServerId ? options.readCache(initialServerId) : undefined;
  const items = ref<T[]>(initialCached ?? []) as Ref<T[]>;
  const loading = ref(false);
  const refreshing = ref(false);
  const error = ref<AppError | null>(null);
  let refreshGen = 0;

  async function refresh(): Promise<void> {
    const serverId = options.serverIdGetter();
    const gen = ++refreshGen;
    if (!serverId) {
      items.value = [];
      error.value = null;
      loading.value = false;
      refreshing.value = false;
      return;
    }

    const cached = options.readCache(serverId);
    const hasCached = cached !== undefined;
    if (hasCached) {
      items.value = cached;
      loading.value = false;
    } else {
      items.value = [];
      loading.value = true;
    }
    refreshing.value = true;
    error.value = null;

    try {
      const list = await options.fetchList(serverId);
      if (gen !== refreshGen) return;
      items.value = list;
      options.writeCache(serverId, list);
    } catch (err) {
      if (gen !== refreshGen) return;
      error.value = toAppError(err, serverId);
      if (!hasCached) {
        items.value = [];
      }
    } finally {
      if (gen === refreshGen) {
        loading.value = false;
        refreshing.value = false;
      }
    }
  }

  return {
    items,
    loading,
    refreshing,
    error,
    refresh,
  };
}
