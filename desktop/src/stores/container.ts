import { computed, ref } from 'vue';
import { defineStore } from 'pinia';
import type { Container } from '@/types/ipc';

export interface CachedContainerEntry {
  serverId: string;
  container: Container;
}

export const useContainerStore = defineStore('container', () => {
  const containersByServer = ref<Record<string, Container[]>>({});

  const allEntries = computed<CachedContainerEntry[]>(() =>
    Object.entries(containersByServer.value).flatMap(([serverId, list]) =>
      list.map((container) => ({ serverId, container })),
    ),
  );

  function setContainersForServer(serverId: string, list: Container[]) {
    containersByServer.value = {
      ...containersByServer.value,
      [serverId]: list,
    };
  }

  function clearServer(serverId: string) {
    const next = { ...containersByServer.value };
    delete next[serverId];
    containersByServer.value = next;
  }

  return {
    containersByServer,
    allEntries,
    setContainersForServer,
    clearServer,
  };
});
