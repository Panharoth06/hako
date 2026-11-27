<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import {
  Check,
  Copy,
  Eye,
  HardDrive,
  Plus,
  RefreshCw,
  Server as ServerIcon,
  Trash2,
} from 'lucide-vue-next';
import MetricSummaryCard from '@/components/dashboard/MetricSummaryCard.vue';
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
import CreateVolumeDialog from '@/components/volumes/CreateVolumeDialog.vue';
import PruneVolumesDialog from '@/components/volumes/PruneVolumesDialog.vue';
import RemoveVolumeDialog from '@/components/volumes/RemoveVolumeDialog.vue';
import VolumeInspectDialog from '@/components/volumes/VolumeInspectDialog.vue';
import { useServers } from '@/composables/useServers';
import { useVolumes } from '@/composables/useVolumes';
import { toAppError } from '@/services/tauri/client';
import { useConnectionStore } from '@/stores/connection';
import { useServerStore } from '@/stores/server';
import type { AppError, DockerVolume, VolumeCreateConfig } from '@/types/ipc';
import { formatBytes, formatDateTime } from '@/utils/formatters';

const route = useRoute();
const router = useRouter();
const serverStore = useServerStore();
const connectionStore = useConnectionStore();
const { loadServers, connectServer } = useServers();

const {
  volumes,
  filteredVolumes,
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
} = useVolumes(() => serverStore.selectedServer?.id);

const createDialogOpen = ref(false);
const creating = ref(false);
const createError = ref<AppError | null>(null);

const pruneDialogOpen = ref(false);
const pruning = ref(false);
const pruneError = ref<AppError | null>(null);

const inspectTarget = ref<DockerVolume | null>(null);

const removeTarget = ref<DockerVolume | null>(null);
const removing = ref(false);
const removeError = ref<AppError | null>(null);

const copiedVolumeName = ref<string | null>(null);
let copyResetTimer: ReturnType<typeof setTimeout> | null = null;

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

const attachedBarPercent = computed(() =>
  volumes.value.length > 0 ? (attachedCount.value / volumes.value.length) * 100 : 0,
);
const unusedBarPercent = computed(() =>
  volumes.value.length > 0 ? (unusedCount.value / volumes.value.length) * 100 : 0,
);

async function syncVolumes() {
  if (serverStore.loading) return;
  if (isDisconnected.value) {
    volumes.value = [];
    error.value = null;
    loading.value = false;
    return;
  }
  await refreshVolumes();
}

async function handleRetry() {
  const srv = serverStore.selectedServer;
  if (srv && error.value?.code === 'AGENT_UNAVAILABLE' && !connectionStore.isConnected(srv.id)) {
    await connectServer(srv.id);
  }
  await syncVolumes();
}

onMounted(async () => {
  if (serverStore.servers.length === 0) {
    await loadServers();
  }
  await syncVolumes();
});

onUnmounted(() => {
  if (copyResetTimer) {
    clearTimeout(copyResetTimer);
  }
});

watch([() => serverStore.selectedServer?.id, isDisconnected], () => {
  createDialogOpen.value = false;
  pruneDialogOpen.value = false;
  inspectTarget.value = null;
  removeTarget.value = null;
  void syncVolumes();
});

function openCreateDialog() {
  createError.value = null;
  createDialogOpen.value = true;
}

async function handleCreateConfirm(config: VolumeCreateConfig) {
  creating.value = true;
  createError.value = null;
  try {
    await createVolume(config);
    createDialogOpen.value = false;
  } catch (err) {
    createError.value = toAppError(err, serverStore.selectedServer?.id);
  } finally {
    creating.value = false;
  }
}

function openRemoveDialog(vol: DockerVolume) {
  removeError.value = null;
  removeTarget.value = vol;
}

async function handleRemoveConfirm() {
  if (!removeTarget.value) return;
  removing.value = true;
  removeError.value = null;
  try {
    await removeVolume(removeTarget.value.name);
    removeTarget.value = null;
  } catch (err) {
    removeError.value = toAppError(err, serverStore.selectedServer?.id);
  } finally {
    removing.value = false;
  }
}

function openPruneDialog() {
  pruneError.value = null;
  pruneDialogOpen.value = true;
}

async function handlePruneConfirm() {
  pruning.value = true;
  pruneError.value = null;
  try {
    await pruneVolumes();
    pruneDialogOpen.value = false;
  } catch (err) {
    pruneError.value = toAppError(err, serverStore.selectedServer?.id);
  } finally {
    pruning.value = false;
  }
}

function openContainer(containerId: string) {
  const serverId = serverStore.selectedServer?.id;
  if (!serverId) return;
  void router.push(
    `/containers/${encodeURIComponent(serverId)}/${encodeURIComponent(containerId)}`,
  );
}

async function copyMountpoint(vol: DockerVolume) {
  if (!navigator.clipboard?.writeText) return;
  try {
    await navigator.clipboard.writeText(vol.mountpoint);
    copiedVolumeName.value = vol.name;
    announcement.value = `Copied mountpoint for ${vol.name}.`;
    if (copyResetTimer) clearTimeout(copyResetTimer);
    copyResetTimer = setTimeout(() => {
      copiedVolumeName.value = null;
    }, 1800);
  } catch {
    // Clipboard unavailable in restricted context
  }
}

function resetFilters() {
  searchQuery.value = '';
  attachmentFilter.value = 'all';
}

const headerLabelClass = 'text-3xs font-semibold uppercase tracking-widest text-fg-subtle';
</script>

<template>
  <div class="space-y-5">
    <div class="sr-only" aria-live="polite" aria-atomic="true">
      {{ announcement }}
    </div>

    <PageHeader
      title="Volumes"
      :description="
        serverStore.selectedServer
          ? `Host: ${serverStore.selectedServer.name} · ${serverStore.selectedServer.host}`
          : 'Select a server to manage persistent Docker volumes.'
      "
    >
      <template #actions>
        <template v-if="serverStore.selectedServer && !isDisconnected">
          <Button size="sm" @click="openCreateDialog">
            <Plus class="h-3.5 w-3.5" aria-hidden="true" />
            Create Volume
          </Button>
          <Button
            variant="outline"
            size="sm"
            :disabled="unusedCount === 0 || loading"
            @click="openPruneDialog"
          >
            <Trash2 class="h-3.5 w-3.5" aria-hidden="true" />
            Prune Unused
          </Button>
          <Button variant="outline" size="sm" :disabled="refreshing" @click="syncVolumes">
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
      @connected="syncVolumes"
    />

    <template v-else>
      <section
        aria-label="Volume summary"
        class="grid grid-cols-1 gap-px overflow-hidden rounded-card border border-border bg-border sm:grid-cols-3"
      >
        <MetricSummaryCard
          class="bg-surface"
          title="Total Volumes"
          :value="String(volumes.length)"
          subtitle="Persistent host storage"
          :loading="loading"
        />
        <MetricSummaryCard
          class="bg-surface"
          title="Attached"
          :value="String(attachedCount)"
          subtitle="Mounted by containers"
          :bar-percent="attachedBarPercent"
          bar-tone="success"
          :loading="loading"
        />
        <MetricSummaryCard
          class="bg-surface"
          title="Unused"
          :value="String(unusedCount)"
          :subtitle="
            unusedReclaimableBytes > 0
              ? `${formatBytes(unusedReclaimableBytes)} unattached`
              : 'No unattached data'
          "
          info-text="Removing a container leaves named volumes intact on disk so database state is preserved."
          :bar-percent="unusedBarPercent"
          bar-tone="warning"
          :loading="loading"
        />
      </section>

      <div class="flex flex-wrap items-center justify-between gap-3">
        <Tabs v-model="attachmentFilter">
          <TabsList aria-label="Filter volumes by attachment">
            <TabsTrigger value="all">All ({{ volumes.length }})</TabsTrigger>
            <TabsTrigger value="attached">Attached ({{ attachedCount }})</TabsTrigger>
            <TabsTrigger value="unused">Unused ({{ unusedCount }})</TabsTrigger>
          </TabsList>
        </Tabs>

        <SearchInput
          v-model="searchQuery"
          placeholder="Filter by name, driver, mountpoint..."
          aria-label="Search volumes"
          :match-count="filteredVolumes.length"
          :total-count="volumes.length"
          slash-focus
          class="w-full sm:w-80"
        />
      </div>

      <ErrorBanner v-if="error" :error="error" @retry="handleRetry" />

      <div
        v-if="!error || loading || volumes.length > 0"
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
          description="Choose a server in the top bar to list its volumes."
          :icon="ServerIcon"
        />

        <EmptyState
          v-else-if="!error && filteredVolumes.length === 0"
          :title="volumes.length === 0 ? 'No volumes' : 'No volumes match'"
          :description="
            volumes.length === 0
              ? 'Create a named volume to persist container data.'
              : 'Try a different attachment filter or search term.'
          "
          :icon="HardDrive"
        >
          <Button v-if="volumes.length === 0" size="sm" @click="openCreateDialog">
            <Plus class="h-3.5 w-3.5" aria-hidden="true" />
            Create Volume
          </Button>
          <Button v-else variant="outline" size="sm" @click="resetFilters">Clear filters</Button>
        </EmptyState>

        <div
          v-else
          tabindex="0"
          role="region"
          aria-label="Docker volumes"
          class="overflow-x-auto dv-scroll"
        >
          <table class="w-full min-w-180 table-fixed border-collapse text-left">
            <colgroup>
              <col class="w-3/12" />
              <col class="w-1/12" />
              <col class="w-3/12" />
              <col class="w-2/12" />
              <col class="w-2/12" />
              <col class="w-24" />
            </colgroup>
            <thead>
              <tr class="border-b border-border bg-surface-muted/60">
                <th scope="col" :class="['px-4 py-2.5 font-semibold', headerLabelClass]">Name</th>
                <th scope="col" :class="['px-3 py-2.5 font-semibold', headerLabelClass]">Driver</th>
                <th scope="col" :class="['px-3 py-2.5 font-semibold', headerLabelClass]">
                  Mountpoint
                </th>
                <th scope="col" :class="['px-3 py-2.5 font-semibold', headerLabelClass]">
                  Attached Containers
                </th>
                <th scope="col" :class="['px-3 py-2.5 font-semibold', headerLabelClass]">
                  Created
                </th>
                <th scope="col" :class="['px-4 py-2.5 text-right font-semibold', headerLabelClass]">
                  Actions
                </th>
              </tr>
            </thead>
            <tbody class="divide-y divide-border/70">
              <tr
                v-for="vol in filteredVolumes"
                :key="vol.name"
                class="transition-colors hover:bg-surface-muted/50"
              >
                <td class="px-4 py-2.5 align-middle">
                  <span class="block truncate font-mono text-meta font-medium text-fg">
                    {{ vol.name }}
                  </span>
                </td>

                <td class="px-3 py-2.5 align-middle">
                  <Badge variant="outline" class="font-mono">{{ vol.driver }}</Badge>
                </td>

                <td class="px-3 py-2.5 align-middle">
                  <div class="flex items-center gap-1.5">
                    <span
                      class="min-w-0 flex-1 truncate font-mono text-2xs text-fg-muted"
                      :title="vol.mountpoint"
                    >
                      {{ vol.mountpoint }}
                    </span>
                    <Button
                      variant="ghost"
                      size="icon-sm"
                      :aria-label="`Copy mountpoint for ${vol.name}`"
                      @click="copyMountpoint(vol)"
                    >
                      <Check
                        v-if="copiedVolumeName === vol.name"
                        class="h-3.5 w-3.5 text-success"
                        aria-hidden="true"
                      />
                      <Copy v-else class="h-3.5 w-3.5" aria-hidden="true" />
                    </Button>
                  </div>
                </td>

                <td class="px-3 py-2.5 align-middle">
                  <Badge v-if="vol.inUseBy.length === 0" variant="warning">Unattached</Badge>
                  <div v-else class="flex flex-wrap gap-1">
                    <button
                      v-for="ctrRef in vol.inUseBy"
                      :key="ctrRef.id"
                      type="button"
                      class="inline-flex items-center rounded-badge border border-success-border bg-success-soft px-1.5 py-0.5 font-mono text-2xs font-medium text-success transition-colors hover:opacity-85 cursor-pointer"
                      @click="openContainer(ctrRef.id)"
                    >
                      {{ ctrRef.name }}
                    </button>
                  </div>
                </td>

                <td class="px-3 py-2.5 align-middle font-mono text-2xs text-fg-subtle">
                  {{ formatDateTime(vol.createdAt) }}
                </td>

                <td class="px-4 py-2.5 text-right align-middle">
                  <div class="inline-flex items-center justify-end gap-1">
                    <Button
                      variant="ghost"
                      size="icon-sm"
                      :aria-label="`Inspect volume ${vol.name}`"
                      @click="inspectTarget = vol"
                    >
                      <Eye class="h-3.5 w-3.5" aria-hidden="true" />
                    </Button>
                    <Button
                      variant="ghost"
                      size="icon-sm"
                      class="text-danger hover:bg-danger-soft"
                      :aria-label="`Remove volume ${vol.name}`"
                      @click="openRemoveDialog(vol)"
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

    <CreateVolumeDialog
      :open="createDialogOpen"
      :submitting="creating"
      :error="createError"
      @update:open="createDialogOpen = $event"
      @confirm="handleCreateConfirm"
    />

    <RemoveVolumeDialog
      :open="removeTarget !== null"
      :volume="removeTarget"
      :submitting="removing"
      :error="removeError"
      @update:open="
        (open) => {
          if (!open) removeTarget = null;
        }
      "
      @confirm="handleRemoveConfirm"
    />

    <PruneVolumesDialog
      :open="pruneDialogOpen"
      :unused-volumes="unusedVolumes"
      :submitting="pruning"
      :error="pruneError"
      @update:open="pruneDialogOpen = $event"
      @confirm="handlePruneConfirm"
    />

    <VolumeInspectDialog
      :open="inspectTarget !== null"
      :volume="inspectTarget"
      @update:open="
        (open) => {
          if (!open) inspectTarget = null;
        }
      "
    />
  </div>
</template>
