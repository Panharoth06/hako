import { computed, ref } from 'vue';
import { defineStore } from 'pinia';
import type { Container, DockerImage, DockerNetwork, DockerVolume } from '@/types/ipc';

export interface CachedContainerEntry {
  serverId: string;
  container: Container;
}

export const useContainerStore = defineStore('container', () => {
  const containersByServer = ref<Record<string, Container[]>>({});
  const imagesByServer = ref<Record<string, DockerImage[]>>({});
  const volumesByServer = ref<Record<string, DockerVolume[]>>({});
  const networksByServer = ref<Record<string, DockerNetwork[]>>({});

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

  function setImagesForServer(serverId: string, list: DockerImage[]) {
    imagesByServer.value = {
      ...imagesByServer.value,
      [serverId]: list,
    };
  }

  function setVolumesForServer(serverId: string, list: DockerVolume[]) {
    volumesByServer.value = {
      ...volumesByServer.value,
      [serverId]: list,
    };
  }

  function setNetworksForServer(serverId: string, list: DockerNetwork[]) {
    networksByServer.value = {
      ...networksByServer.value,
      [serverId]: list,
    };
  }

  function clearServer(serverId: string) {
    const nextContainers = { ...containersByServer.value };
    const nextImages = { ...imagesByServer.value };
    const nextVolumes = { ...volumesByServer.value };
    const nextNetworks = { ...networksByServer.value };
    delete nextContainers[serverId];
    delete nextImages[serverId];
    delete nextVolumes[serverId];
    delete nextNetworks[serverId];
    containersByServer.value = nextContainers;
    imagesByServer.value = nextImages;
    volumesByServer.value = nextVolumes;
    networksByServer.value = nextNetworks;
  }

  return {
    containersByServer,
    imagesByServer,
    volumesByServer,
    networksByServer,
    allEntries,
    setContainersForServer,
    setImagesForServer,
    setVolumesForServer,
    setNetworksForServer,
    clearServer,
  };
});
