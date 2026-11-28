<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue';
import { useRouter } from 'vue-router';
import { Box, Server as ServerIcon } from 'lucide-vue-next';
import ServerDisconnectedState from '@/components/servers/ServerDisconnectedState.vue';
import ContainerTerminal from '@/components/terminal/ContainerTerminal.vue';
import Button from '@/components/ui/Button.vue';
import EmptyState from '@/components/ui/EmptyState.vue';
import ErrorBanner from '@/components/ui/ErrorBanner.vue';
import PageHeader from '@/components/ui/PageHeader.vue';
import Select, { type SelectOption } from '@/components/ui/Select.vue';
import { useContainers } from '@/composables/useContainers';
import { useServers } from '@/composables/useServers';
import { useConnectionStore } from '@/stores/connection';
import { useServerStore } from '@/stores/server';

const router = useRouter();
const serverStore = useServerStore();
const connectionStore = useConnectionStore();
const { loadServers } = useServers();
const { containers, loading, error, refreshContainers } = useContainers(
  () => serverStore.selectedServer?.id,
);

const selectedContainerId = ref<string>('');
let lastSyncedServerId: string | undefined;

const explicitConnectionState = computed(() => {
  const srv = serverStore.selectedServer;
  return srv ? connectionStore.statusByServer[srv.id] : undefined;
});

const isDisconnected = computed(
  () =>
    explicitConnectionState.value === 'DISCONNECTED' ||
    explicitConnectionState.value === 'CONNECTING' ||
    explicitConnectionState.value === 'AUTHENTICATING' ||
    explicitConnectionState.value === 'RECONNECTING',
);

const runningContainers = computed(() => containers.value.filter((c) => c.state === 'running'));

const containerOptions = computed<SelectOption[]>(() =>
  runningContainers.value.map((c) => ({
    value: c.id,
    label: c.name,
    description: c.image,
  })),
);

const selectedContainerName = computed(
  () => runningContainers.value.find((c) => c.id === selectedContainerId.value)?.name,
);

async function syncContainers() {
  if (serverStore.loading) return;
  const currentServerId = serverStore.selectedServer?.id;
  if (currentServerId !== lastSyncedServerId) {
    lastSyncedServerId = currentServerId;
    selectedContainerId.value = '';
  }
  if (isDisconnected.value) {
    containers.value = [];
    error.value = null;
    selectedContainerId.value = '';
    return;
  }
  await refreshContainers();
  if (
    !selectedContainerId.value ||
    !runningContainers.value.some((c) => c.id === selectedContainerId.value)
  ) {
    selectedContainerId.value = runningContainers.value[0]?.id ?? '';
  }
}

onMounted(async () => {
  if (serverStore.servers.length === 0) {
    await loadServers();
  }
  await syncContainers();
});

watch([() => serverStore.selectedServer?.id, isDisconnected], () => {
  void syncContainers();
});
</script>

<template>
  <div class="flex min-h-0 flex-1 flex-col gap-5">
    <PageHeader
      class="shrink-0"
      title="Terminal"
      description="Interactive Docker exec sessions without inbound SSH shells."
    >
      <template v-if="!isDisconnected && serverStore.selectedServer" #actions>
        <Select
          v-model="selectedContainerId"
          :options="containerOptions"
          :disabled="loading || containerOptions.length === 0"
          :placeholder="loading ? 'Loading containers...' : 'Select running container...'"
          aria-label="Select container for terminal"
          class="w-72"
        />
      </template>
    </PageHeader>

    <div v-if="!serverStore.selectedServer" class="rounded-card border border-border bg-surface">
      <EmptyState
        title="No server selected"
        description="Choose a server in the top bar to start an interactive shell."
        :icon="ServerIcon"
      />
    </div>

    <ServerDisconnectedState
      v-else-if="isDisconnected"
      :server="serverStore.selectedServer"
      @connected="syncContainers"
    />

    <template v-else>
      <ErrorBanner v-if="error" :error="error" @retry="syncContainers" />

      <div
        v-else-if="!loading && runningContainers.length === 0"
        class="rounded-card border border-border bg-surface"
      >
        <EmptyState
          title="No running containers"
          description="Start a container on this host before opening an interactive shell."
          :icon="Box"
        >
          <Button size="sm" variant="outline" @click="router.push('/containers')">
            Open Containers
          </Button>
        </EmptyState>
      </div>

      <ContainerTerminal
        v-else
        fill-height
        :server-id="serverStore.selectedServer?.id"
        :container-id="selectedContainerId"
        :container-name="selectedContainerName"
      />
    </template>
  </div>
</template>
