<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue';
import { useRoute } from 'vue-router';
import {
  Eye,
  Network as NetworkIcon,
  Plus,
  RefreshCw,
  Server as ServerIcon,
  Trash2,
} from 'lucide-vue-next';
import MetricSummaryCard from '@/components/dashboard/MetricSummaryCard.vue';
import CreateNetworkDialog from '@/components/networks/CreateNetworkDialog.vue';
import NetworkInspectDialog from '@/components/networks/NetworkInspectDialog.vue';
import RemoveNetworkDialog from '@/components/networks/RemoveNetworkDialog.vue';
import ServerDisconnectedState from '@/components/servers/ServerDisconnectedState.vue';
import Badge from '@/components/ui/Badge.vue';
import Button from '@/components/ui/Button.vue';
import EmptyState from '@/components/ui/EmptyState.vue';
import ErrorBanner from '@/components/ui/ErrorBanner.vue';
import PageHeader from '@/components/ui/PageHeader.vue';
import SearchInput from '@/components/ui/SearchInput.vue';
import Skeleton from '@/components/ui/Skeleton.vue';
import Tabs from '@/components/ui/Tabs.vue';
import TabsList from '@/components/ui/TabsList.vue';
import TabsTrigger from '@/components/ui/TabsTrigger.vue';
import { useNetworks } from '@/composables/useNetworks';
import { useServers } from '@/composables/useServers';
import { getIpcClient, toAppError } from '@/services/tauri/client';
import { useConnectionStore } from '@/stores/connection';
import { useServerStore } from '@/stores/server';
import type { AppError, Container, DockerNetwork, NetworkCreateConfig } from '@/types/ipc';

const route = useRoute();
const serverStore = useServerStore();
const connectionStore = useConnectionStore();
const { loadServers, connectServer } = useServers();

const {
  networks,
  filteredNetworks,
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
} = useNetworks(() => serverStore.selectedServer?.id);

const createDialogOpen = ref(false);
const creating = ref(false);
const createError = ref<AppError | null>(null);

const inspectNetworkId = ref<string | null>(null);
const availableContainers = ref<Container[]>([]);
const inspectBusy = ref(false);
const inspectError = ref<AppError | null>(null);

const removeTarget = ref<DockerNetwork | null>(null);
const removing = ref(false);
const removeError = ref<AppError | null>(null);

function syncQueryFromRoute() {
  const q = route.query.q;
  if (typeof q === 'string') {
    searchQuery.value = q;
  }
}

syncQueryFromRoute();

watch(
  () => route.query.q,
  () => {
    syncQueryFromRoute();
  },
);

const inspectTarget = computed(
  () => networks.value.find((n) => n.id === inspectNetworkId.value) ?? null,
);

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

async function syncNetworks() {
  if (serverStore.loading) return;
  if (isDisconnected.value) {
    networks.value = [];
    error.value = null;
    loading.value = false;
    return;
  }
  await refreshNetworks();
}

async function handleRetry() {
  const srv = serverStore.selectedServer;
  if (srv && error.value?.code === 'AGENT_UNAVAILABLE' && !connectionStore.isConnected(srv.id)) {
    await connectServer(srv.id);
  }
  await syncNetworks();
}

onMounted(async () => {
  if (serverStore.servers.length === 0) {
    await loadServers();
  }
  await syncNetworks();
});

watch([() => serverStore.selectedServer?.id, isDisconnected], () => {
  createDialogOpen.value = false;
  inspectNetworkId.value = null;
  availableContainers.value = [];
  removeTarget.value = null;
  void syncNetworks();
});

function openCreateDialog() {
  createError.value = null;
  createDialogOpen.value = true;
}

async function handleCreateConfirm(config: NetworkCreateConfig) {
  creating.value = true;
  createError.value = null;
  try {
    await createNetwork(config);
    createDialogOpen.value = false;
  } catch (err) {
    createError.value = toAppError(err, serverStore.selectedServer?.id);
  } finally {
    creating.value = false;
  }
}

async function openInspectDialog(net: DockerNetwork) {
  inspectError.value = null;
  availableContainers.value = [];
  inspectNetworkId.value = net.id;
  const serverId = serverStore.selectedServer?.id;
  if (!serverId) return;
  try {
    const containers = await getIpcClient().containerList(serverId);
    if (inspectNetworkId.value === net.id && serverStore.selectedServer?.id === serverId) {
      availableContainers.value = containers;
    }
  } catch (err) {
    if (inspectNetworkId.value === net.id && serverStore.selectedServer?.id === serverId) {
      inspectError.value = toAppError(err, serverId);
    }
  }
}

async function handleConnectContainer(containerId: string) {
  if (!inspectTarget.value) return;
  inspectBusy.value = true;
  inspectError.value = null;
  try {
    await connectContainer(inspectTarget.value.id, containerId);
  } catch (err) {
    inspectError.value = toAppError(err, serverStore.selectedServer?.id);
  } finally {
    inspectBusy.value = false;
  }
}

async function handleDisconnectContainer(containerId: string) {
  if (!inspectTarget.value) return;
  inspectBusy.value = true;
  inspectError.value = null;
  try {
    await disconnectContainer(inspectTarget.value.id, containerId);
  } catch (err) {
    inspectError.value = toAppError(err, serverStore.selectedServer?.id);
  } finally {
    inspectBusy.value = false;
  }
}

function openRemoveDialog(net: DockerNetwork) {
  if (net.isBuiltIn) return;
  removeError.value = null;
  removeTarget.value = net;
}

async function handleRemoveConfirm() {
  if (!removeTarget.value) return;
  removing.value = true;
  removeError.value = null;
  try {
    await removeNetwork(removeTarget.value.id, removeTarget.value.name);
    removeTarget.value = null;
  } catch (err) {
    removeError.value = toAppError(err, serverStore.selectedServer?.id);
  } finally {
    removing.value = false;
  }
}

function resetFilters() {
  searchQuery.value = '';
  kindFilter.value = 'all';
}

const headerLabelClass = 'text-3xs font-semibold uppercase tracking-widest text-fg-subtle';
</script>

<template>
  <div class="space-y-5">
    <div class="sr-only" aria-live="polite" aria-atomic="true">
      {{ announcement }}
    </div>

    <PageHeader
      title="Networks"
      :description="
        serverStore.selectedServer
          ? `Host: ${serverStore.selectedServer.name} · ${serverStore.selectedServer.host}`
          : 'Select a server to manage Docker networks.'
      "
    >
      <template #actions>
        <template v-if="serverStore.selectedServer && !isDisconnected">
          <Button size="sm" @click="openCreateDialog">
            <Plus class="h-3.5 w-3.5" aria-hidden="true" />
            Create Network
          </Button>
          <Button variant="outline" size="sm" :disabled="refreshing" @click="syncNetworks">
            <RefreshCw
              class="h-3.5 w-3.5"
              :class="{ 'animate-spin': refreshing }"
              aria-hidden="true"
            />
            Refresh
          </Button>
        </template>
      </template>
    </PageHeader>

    <ServerDisconnectedState
      v-if="serverStore.selectedServer && isDisconnected"
      :server="serverStore.selectedServer"
      @connected="syncNetworks"
    />

    <template v-else>
      <section
        aria-label="Network summary"
        class="grid grid-cols-1 gap-px overflow-hidden rounded-card border border-border bg-border sm:grid-cols-3"
      >
        <MetricSummaryCard
          class="bg-surface"
          title="Total Networks"
          :value="String(networks.length)"
          subtitle="Configured Docker networks"
          :loading="loading"
        />
        <MetricSummaryCard
          class="bg-surface"
          title="Custom Bridges"
          :value="String(customBridgeCount)"
          :subtitle="`${customCount} user-defined total`"
          info-text="User-defined bridge networks resolve container names via Docker's embedded DNS; the default 'bridge' network does not."
          :loading="loading"
        />
        <MetricSummaryCard
          class="bg-surface"
          title="System Built-in"
          :value="String(systemCount)"
          subtitle="bridge, host, and none"
          :loading="loading"
        />
      </section>

      <div class="flex flex-wrap items-center justify-between gap-3">
        <Tabs v-model="kindFilter">
          <TabsList aria-label="Filter networks by type">
            <TabsTrigger value="all">All ({{ networks.length }})</TabsTrigger>
            <TabsTrigger value="custom">Custom ({{ customCount }})</TabsTrigger>
            <TabsTrigger value="system">System ({{ systemCount }})</TabsTrigger>
          </TabsList>
        </Tabs>

        <SearchInput
          v-model="searchQuery"
          placeholder="Filter by name, driver, subnet..."
          aria-label="Search networks"
          :match-count="filteredNetworks.length"
          :total-count="networks.length"
          slash-focus
          class="w-full sm:w-80"
        />
      </div>

      <ErrorBanner v-if="error" :error="error" @retry="handleRetry" />

      <div
        v-if="!error || loading || networks.length > 0"
        class="overflow-hidden rounded-card border border-border bg-surface"
      >
        <div v-if="loading" class="space-y-0 p-3">
          <div v-for="n in 5" :key="n" class="flex h-12 items-center">
            <Skeleton class="h-8 w-full" />
          </div>
        </div>

        <EmptyState
          v-else-if="!serverStore.selectedServer"
          title="No server selected"
          description="Choose a server in the top bar to list its networks."
          :icon="ServerIcon"
        />

        <EmptyState
          v-else-if="!error && filteredNetworks.length === 0"
          :title="networks.length === 0 ? 'No networks' : 'No networks match'"
          :description="
            networks.length === 0
              ? 'Create a custom bridge network for container DNS isolation.'
              : 'Try a different filter or search term.'
          "
          :icon="NetworkIcon"
        >
          <Button v-if="networks.length === 0" size="sm" @click="openCreateDialog">
            <Plus class="h-3.5 w-3.5" aria-hidden="true" />
            Create Network
          </Button>
          <Button v-else variant="outline" size="sm" @click="resetFilters">Clear filters</Button>
        </EmptyState>

        <div
          v-else
          tabindex="0"
          role="region"
          aria-label="Docker networks"
          class="overflow-x-auto dv-scroll"
        >
          <table class="w-full min-w-180 table-fixed border-collapse text-left">
            <colgroup>
              <col class="w-3/12" />
              <col class="w-2/12" />
              <col class="w-3/12" />
              <col class="w-2/12" />
              <col class="w-24" />
            </colgroup>
            <thead>
              <tr class="border-b border-border bg-surface-muted/60">
                <th scope="col" :class="['px-4 py-2.5 font-semibold', headerLabelClass]">Name</th>
                <th scope="col" :class="['px-3 py-2.5 font-semibold', headerLabelClass]">Driver</th>
                <th scope="col" :class="['px-3 py-2.5 font-semibold', headerLabelClass]">
                  Subnet / Gateway
                </th>
                <th scope="col" :class="['px-3 py-2.5 font-semibold', headerLabelClass]">
                  Connected
                </th>
                <th scope="col" :class="['px-4 py-2.5 text-right font-semibold', headerLabelClass]">
                  Actions
                </th>
              </tr>
            </thead>
            <tbody class="divide-y divide-border/70">
              <tr
                v-for="net in filteredNetworks"
                :key="net.id"
                class="transition-colors hover:bg-surface-muted/50"
              >
                <td class="px-4 py-2.5 align-middle">
                  <div class="flex flex-wrap items-center gap-1.5">
                    <span class="truncate font-mono text-meta font-medium text-fg">
                      {{ net.name }}
                    </span>
                    <Badge v-if="net.isBuiltIn" variant="outline">System</Badge>
                    <Badge v-if="net.internal" variant="warning">Internal</Badge>
                  </div>
                </td>

                <td class="px-3 py-2.5 align-middle">
                  <span class="font-mono text-2xs text-fg-muted">
                    {{ net.driver }}
                  </span>
                  <span class="ml-1.5 text-3xs text-fg-subtle">({{ net.scope }})</span>
                </td>

                <td class="px-3 py-2.5 align-middle font-mono text-2xs text-fg-muted">
                  {{ net.subnet || '—' }} / {{ net.gateway || '—' }}
                </td>

                <td class="px-3 py-2.5 align-middle">
                  <Badge :variant="net.containers.length > 0 ? 'success' : 'default'">
                    {{ net.containers.length }}
                    {{ net.containers.length === 1 ? 'container' : 'containers' }}
                  </Badge>
                </td>

                <td class="px-4 py-2.5 text-right align-middle">
                  <div class="inline-flex items-center justify-end gap-1">
                    <Button
                      variant="ghost"
                      size="icon-sm"
                      :aria-label="`Inspect and manage network ${net.name}`"
                      @click="openInspectDialog(net)"
                    >
                      <Eye class="h-3.5 w-3.5" aria-hidden="true" />
                    </Button>
                    <Button
                      variant="ghost"
                      size="icon-sm"
                      :disabled="net.isBuiltIn"
                      class="text-danger hover:bg-danger-soft"
                      :aria-label="
                        net.isBuiltIn
                          ? `Built-in network ${net.name} cannot be removed`
                          : `Remove network ${net.name}`
                      "
                      @click="openRemoveDialog(net)"
                    >
                      <Trash2 class="h-3.5 w-3.5" aria-hidden="true" />
                    </Button>
                  </div>
                </td>
              </tr>
            </tbody>
          </table>
        </div>
      </div>
    </template>

    <CreateNetworkDialog
      :open="createDialogOpen"
      :submitting="creating"
      :error="createError"
      @update:open="createDialogOpen = $event"
      @confirm="handleCreateConfirm"
    />

    <NetworkInspectDialog
      :open="inspectTarget !== null"
      :network="inspectTarget"
      :available-containers="availableContainers"
      :busy="inspectBusy"
      :error="inspectError"
      @update:open="
        (open) => {
          if (!open) inspectNetworkId = null;
        }
      "
      @connect="handleConnectContainer"
      @disconnect="handleDisconnectContainer"
    />

    <RemoveNetworkDialog
      :open="removeTarget !== null"
      :network="removeTarget"
      :submitting="removing"
      :error="removeError"
      @update:open="
        (open) => {
          if (!open) removeTarget = null;
        }
      "
      @confirm="handleRemoveConfirm"
    />
  </div>
</template>
