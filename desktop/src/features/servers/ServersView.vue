<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { Plus, Search, Server as ServerIcon } from 'lucide-vue-next';
import AddServerDialog from '@/components/servers/AddServerDialog.vue';
import ServerCard from '@/components/servers/ServerCard.vue';
import Button from '@/components/ui/Button.vue';
import Dialog from '@/components/ui/Dialog.vue';
import EmptyState from '@/components/ui/EmptyState.vue';
import ErrorBanner from '@/components/ui/ErrorBanner.vue';
import Input from '@/components/ui/Input.vue';
import PageHeader from '@/components/ui/PageHeader.vue';
import Skeleton from '@/components/ui/Skeleton.vue';
import Tabs from '@/components/ui/Tabs.vue';
import TabsList from '@/components/ui/TabsList.vue';
import TabsTrigger from '@/components/ui/TabsTrigger.vue';
import { useServers } from '@/composables/useServers';
import { isAppError, toAppError } from '@/services/tauri/client';
import { useConnectionStore } from '@/stores/connection';
import { useServerStore } from '@/stores/server';
import type { AppError, Server } from '@/types/ipc';

const serverStore = useServerStore();
const connectionStore = useConnectionStore();
const { loadServers, connectServer, disconnectServer, removeServer, actionError } = useServers();

const filterTab = ref<'all' | 'connected' | 'disconnected'>('all');
const searchQuery = ref('');
const addDialogOpen = ref(false);
const pendingRemoval = ref<Server | null>(null);
const removing = ref(false);
const removeError = ref<AppError | null>(null);

onMounted(() => {
  if (serverStore.servers.length === 0) {
    void loadServers();
  }
});

const filteredServers = computed(() => {
  const q = searchQuery.value.trim().toLowerCase();
  return serverStore.servers.filter((srv) => {
    const connected = connectionStore.isConnected(srv.id);
    if (filterTab.value === 'connected' && !connected) return false;
    if (filterTab.value === 'disconnected' && connected) return false;
    if (!q) return true;
    return (
      srv.name.toLowerCase().includes(q) ||
      srv.host.toLowerCase().includes(q) ||
      (srv.sshHostAlias?.toLowerCase().includes(q) ?? false)
    );
  });
});

function resetFilters() {
  filterTab.value = 'all';
  searchQuery.value = '';
}

function promptRemove(server: Server) {
  removeError.value = null;
  pendingRemoval.value = server;
}

async function confirmRemove() {
  if (!pendingRemoval.value) return;
  removing.value = true;
  removeError.value = null;
  try {
    await removeServer(pendingRemoval.value.id);
    pendingRemoval.value = null;
  } catch (err) {
    removeError.value = isAppError(err) ? err : toAppError(err, pendingRemoval.value.id);
  } finally {
    removing.value = false;
  }
}
</script>

<template>
  <div class="space-y-5">
    <PageHeader
      title="Servers"
      description="Manage SSH auto-bootstrap and direct mTLS agent connections."
    >
      <template #actions>
        <Button @click="addDialogOpen = true">
          <Plus class="h-4 w-4" aria-hidden="true" />
          Add Server
        </Button>
      </template>
    </PageHeader>

    <div class="flex flex-wrap items-center justify-between gap-3">
      <Tabs v-model="filterTab">
        <TabsList aria-label="Filter servers by connection state">
          <TabsTrigger value="all">All ({{ serverStore.servers.length }})</TabsTrigger>
          <TabsTrigger value="connected">
            Connected ({{ connectionStore.connectedServerIds.length }})
          </TabsTrigger>
          <TabsTrigger value="disconnected">
            Disconnected ({{
              Math.max(0, serverStore.servers.length - connectionStore.connectedServerIds.length)
            }})
          </TabsTrigger>
        </TabsList>
      </Tabs>

      <div class="relative w-full sm:w-64">
        <Search
          class="pointer-events-none absolute left-2.5 top-2.5 h-3.5 w-3.5 text-fg-subtle"
          aria-hidden="true"
        />
        <Input
          v-model="searchQuery"
          placeholder="Filter servers..."
          aria-label="Filter servers"
          class="pl-8"
        />
      </div>
    </div>

    <ErrorBanner v-if="actionError" :error="actionError" @retry="loadServers" />

    <div v-if="serverStore.loading" class="space-y-3">
      <Skeleton v-for="n in 3" :key="n" class="h-24 w-full" />
    </div>

    <div
      v-else-if="serverStore.servers.length === 0"
      class="rounded-card border border-border bg-surface"
    >
      <EmptyState
        title="No servers configured"
        description="Add an SSH host or enroll a direct mTLS agent to get started."
        :icon="ServerIcon"
      >
        <Button size="sm" @click="addDialogOpen = true">
          <Plus class="h-3.5 w-3.5" aria-hidden="true" />
          Add Server
        </Button>
      </EmptyState>
    </div>

    <div
      v-else-if="filteredServers.length === 0"
      class="rounded-card border border-border bg-surface"
    >
      <EmptyState
        title="No servers match"
        description="Try a different connection filter or search term."
        :icon="Search"
      >
        <Button variant="outline" size="sm" @click="resetFilters">Clear filters</Button>
      </EmptyState>
    </div>

    <div v-else class="space-y-3">
      <ServerCard
        v-for="srv in filteredServers"
        :key="srv.id"
        :server="srv"
        :info="serverStore.metadataByServer[srv.id]"
        :selected="serverStore.selectedServer?.id === srv.id"
        @select="serverStore.selectServer($event)"
        @connect="connectServer"
        @disconnect="disconnectServer"
        @remove="promptRemove"
      />
    </div>

    <AddServerDialog v-model:open="addDialogOpen" />

    <Dialog
      :open="pendingRemoval !== null"
      title="Remove Server"
      description="This deletes the local server profile and pinned credential reference."
      @update:open="
        (open) => {
          if (!open) {
            pendingRemoval = null;
            removeError = null;
          }
        }
      "
    >
      <p class="text-body text-fg">
        Remove <span class="font-semibold">{{ pendingRemoval?.name }}</span> (<span
          class="font-mono text-meta"
          >{{ pendingRemoval?.host }}</span
        >)?
      </p>

      <ErrorBanner v-if="removeError" :error="removeError" class="mt-3" @retry="confirmRemove" />

      <template #footer>
        <Button variant="outline" @click="pendingRemoval = null">Cancel</Button>
        <Button variant="destructive" :disabled="removing" @click="confirmRemove">
          {{ removing ? 'Removing...' : 'Remove Server' }}
        </Button>
      </template>
    </Dialog>
  </div>
</template>
