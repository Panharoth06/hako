<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue';
import { useRouter } from 'vue-router';
import { useVirtualizer } from '@tanstack/vue-virtual';
import { ArrowDown, ArrowUp, Box, RefreshCw, Server as ServerIcon, Trash2 } from 'lucide-vue-next';
import ContainerRow from '@/components/containers/ContainerRow.vue';
import ContainerStackRow from '@/components/containers/ContainerStackRow.vue';
import RemoveContainerDialog from '@/components/containers/RemoveContainerDialog.vue';
import ServerDisconnectedState from '@/components/servers/ServerDisconnectedState.vue';
import Button from '@/components/ui/Button.vue';
import Checkbox from '@/components/ui/Checkbox.vue';
import EmptyState from '@/components/ui/EmptyState.vue';
import ErrorBanner from '@/components/ui/ErrorBanner.vue';
import InfoDisclosure from '@/components/ui/InfoDisclosure.vue';
import PageHeader from '@/components/ui/PageHeader.vue';
import SearchInput from '@/components/ui/SearchInput.vue';
import Skeleton from '@/components/ui/Skeleton.vue';
import Tabs from '@/components/ui/Tabs.vue';
import TabsList from '@/components/ui/TabsList.vue';
import TabsTrigger from '@/components/ui/TabsTrigger.vue';
import {
  type ContainerSortField,
  type DisplayContainerRow,
  useContainers,
} from '@/composables/useContainers';
import {
  getLatestContainerStatsMap,
  isServerBackgroundStatsActive,
  useContainerStats,
} from '@/composables/useMetrics';
import { useServers } from '@/composables/useServers';
import { CONTAINER_GRID_CLASS, CONTAINER_ROW_HEIGHT } from '@/lib/containerTable';
import { useConnectionStore } from '@/stores/connection';
import { useServerStore } from '@/stores/server';
import type { Container, ContainerActionType } from '@/types/ipc';

const router = useRouter();
const serverStore = useServerStore();
const connectionStore = useConnectionStore();
const { loadServers, connectServer } = useServers();

const {
  latestByContainer,
  start: startContainerStats,
  stop: stopContainerStats,
} = useContainerStats();

const {
  containers,
  filteredContainers,
  displayRows,
  hasComposeStacks,
  viewMode,
  loading,
  refreshing,
  error,
  announcement,
  searchQuery,
  stateFilter,
  sortField,
  sortDirection,
  selectedIds,
  pendingActions,
  toggleSort,
  toggleSelection,
  toggleSelectAll,
  toggleStackExpanded,
  getStackSelectionState,
  toggleStackSelection,
  refreshContainers,
  runAction,
  runBulkAction,
  runStackAction,
} = useContainers(
  () => serverStore.selectedServer?.id,
  () => {
    const srvId = serverStore.selectedServer?.id;
    if (srvId && isServerBackgroundStatsActive(srvId)) {
      return getLatestContainerStatsMap(srvId);
    }
    return latestByContainer.value;
  },
);

const scrollContainerRef = ref<HTMLElement | null>(null);
const focusedIndex = ref(0);
const pendingRemoveTargets = ref<Container[]>([]);
const removing = ref(false);

const rowVirtualizer = useVirtualizer(
  computed(() => ({
    count: displayRows.value.length,
    getScrollElement: () => scrollContainerRef.value,
    estimateSize: () => CONTAINER_ROW_HEIGHT,
    overscan: 8,
    initialRect: { width: 1000, height: 520 },
  })),
);

const virtualRows = computed(() => rowVirtualizer.value.getVirtualItems());
const totalSize = computed(() => rowVirtualizer.value.getTotalSize());

const runningCount = computed(() => containers.value.filter((c) => c.state === 'running').length);
const stoppedCount = computed(() => containers.value.length - runningCount.value);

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

const allSelected = computed(
  () =>
    filteredContainers.value.length > 0 &&
    filteredContainers.value.every((c) => selectedIds.value.has(c.id)),
);

async function syncContainers() {
  if (serverStore.loading) return;
  if (isDisconnected.value) {
    containers.value = [];
    error.value = null;
    loading.value = false;
    return;
  }
  await refreshContainers();
}

function measureRow(el: unknown) {
  if (el instanceof HTMLElement && el.getBoundingClientRect().height > 0) {
    rowVirtualizer.value.measureElement(el);
  }
}

async function handleRetry() {
  const srv = serverStore.selectedServer;
  if (srv && error.value?.code === 'AGENT_UNAVAILABLE' && !connectionStore.isConnected(srv.id)) {
    await connectServer(srv.id);
  }
  await syncContainers();
}

onMounted(async () => {
  if (serverStore.servers.length === 0) {
    await loadServers();
  }
  await syncContainers();
});

watch([() => serverStore.selectedServer?.id, isDisconnected], () => {
  focusedIndex.value = 0;
  pendingRemoveTargets.value = [];
  void syncContainers();
});

const activeStatsIds = computed(() =>
  containers.value
    .filter((c) => c.state === 'running' || c.state === 'paused')
    .map((c) => c.id)
    .sort(),
);

const activeStatsKey = computed(() => activeStatsIds.value.join(','));

watch(
  [
    () => serverStore.selectedServer?.id,
    isDisconnected,
    activeStatsKey,
    () =>
      serverStore.selectedServer?.id
        ? isServerBackgroundStatsActive(serverStore.selectedServer.id)
        : false,
  ],
  ([srvId, disconnected, , backgroundActive]) => {
    if (!srvId || disconnected || backgroundActive || activeStatsIds.value.length === 0) {
      void stopContainerStats();
      return;
    }
    void startContainerStats(srvId, activeStatsIds.value);
  },
  { immediate: true },
);

watch(
  () => displayRows.value.length,
  (len) => {
    if (focusedIndex.value >= len) {
      focusedIndex.value = Math.max(0, len - 1);
    }
  },
);

function openContainerDetail(
  container: Container,
  tab?: 'overview' | 'logs' | 'terminal' | 'statistics' | 'inspect',
) {
  const srvId = serverStore.selectedServer?.id;
  if (!srvId) return;
  const basePath = `/containers/${encodeURIComponent(srvId)}/${encodeURIComponent(container.id)}`;
  void router.push(tab ? `${basePath}?tab=${tab}` : basePath);
}

async function handleAction(container: Container, action: ContainerActionType) {
  if (action === 'remove') {
    pendingRemoveTargets.value = [container];
    return;
  }
  await runAction(container.id, action);
}

async function handleStackAction(project: string, action: 'start' | 'stop' | 'restart' | 'remove') {
  if (action === 'remove') {
    const targets = containers.value.filter((c) => c.composeProject?.trim() === project);
    if (targets.length > 0) {
      pendingRemoveTargets.value = targets;
    }
    return;
  }
  await runStackAction(project, action);
}

function isStackBusy(stackContainers: Container[]): boolean {
  return stackContainers.some((c) => pendingActions.value[c.id] !== undefined);
}

function promptBulkRemove() {
  const targets = filteredContainers.value.filter((c) => selectedIds.value.has(c.id));
  if (targets.length > 0) {
    pendingRemoveTargets.value = targets;
  }
}

async function confirmRemove(force: boolean) {
  if (pendingRemoveTargets.value.length === 0) return;
  removing.value = true;
  try {
    const ids = pendingRemoveTargets.value.map((c) => c.id);
    await runBulkAction(ids, 'remove', { force });
    pendingRemoveTargets.value = [];
  } finally {
    removing.value = false;
  }
}

function clearSelection() {
  selectedIds.value = new Set();
}

function resetFilters() {
  searchQuery.value = '';
  stateFilter.value = 'all';
}

function focusRow(index: number) {
  const len = displayRows.value.length;
  if (len === 0) return;
  const clamped = Math.max(0, Math.min(len - 1, index));
  focusedIndex.value = clamped;
  rowVirtualizer.value.scrollToIndex(clamped);
  requestAnimationFrame(() => {
    const rowEl = scrollContainerRef.value?.querySelector<HTMLElement>(
      `[data-row-index="${clamped}"] [role="row"]`,
    );
    rowEl?.focus();
  });
}

function handleRowKeydown(event: KeyboardEvent, index: number, row: DisplayContainerRow) {
  if (event.target instanceof HTMLButtonElement) return;
  switch (event.key) {
    case 'ArrowDown':
      event.preventDefault();
      focusRow(index + 1);
      break;
    case 'ArrowUp':
      event.preventDefault();
      focusRow(index - 1);
      break;
    case 'Home':
      event.preventDefault();
      focusRow(0);
      break;
    case 'End':
      event.preventDefault();
      focusRow(displayRows.value.length - 1);
      break;
    case 'ArrowLeft':
      if (row.kind === 'stack' && row.expanded) {
        event.preventDefault();
        toggleStackExpanded(row.project, false);
      }
      break;
    case 'ArrowRight':
      if (row.kind === 'stack' && !row.expanded) {
        event.preventDefault();
        toggleStackExpanded(row.project, true);
      }
      break;
    case ' ':
      if (row.kind === 'stack') {
        event.preventDefault();
        toggleStackExpanded(row.project);
      }
      break;
    case 'Enter':
      event.preventDefault();
      if (row.kind === 'stack') {
        toggleStackExpanded(row.project);
      } else {
        openContainerDetail(row.container);
      }
      break;
  }
}

const columns: Array<{ key: ContainerSortField; label: string }> = [
  { key: 'name', label: 'Name' },
  { key: 'image', label: 'Image' },
  { key: 'state', label: 'State' },
];

const headerLabelClass = 'text-3xs font-semibold uppercase tracking-widest text-fg-subtle';
</script>

<template>
  <div class="flex min-h-0 flex-1 flex-col gap-5">
    <div class="sr-only" aria-live="polite" aria-atomic="true">
      {{ announcement }}
    </div>

    <PageHeader
      class="shrink-0"
      title="Containers"
      :description="
        serverStore.selectedServer
          ? `Host: ${serverStore.selectedServer.name} · ${serverStore.selectedServer.host}`
          : 'Select a server to list its containers.'
      "
    >
      <template #actions>
        <Button v-if="selectedIds.size > 0" variant="ghost" size="sm" @click="clearSelection">
          Clear
        </Button>
        <Button
          v-if="selectedIds.size > 0"
          variant="destructive"
          size="sm"
          @click="promptBulkRemove"
        >
          <Trash2 class="h-3.5 w-3.5" aria-hidden="true" />
          Remove ({{ selectedIds.size }})
        </Button>

        <Button
          v-if="!isDisconnected"
          variant="outline"
          size="sm"
          :disabled="refreshing"
          @click="syncContainers"
        >
          <RefreshCw
            class="h-3.5 w-3.5"
            :class="{ 'animate-spin': refreshing }"
            aria-hidden="true"
          />
          Refresh
        </Button>
      </template>
    </PageHeader>

    <ServerDisconnectedState
      v-if="serverStore.selectedServer && isDisconnected"
      :server="serverStore.selectedServer"
      @connected="syncContainers"
    />

    <template v-else>
      <div class="flex shrink-0 flex-wrap items-center justify-between gap-3">
        <div class="flex flex-wrap items-center gap-2.5">
          <Tabs v-model="stateFilter">
            <TabsList aria-label="Filter containers by state">
              <TabsTrigger value="all">All ({{ containers.length }})</TabsTrigger>
              <TabsTrigger value="running">Running ({{ runningCount }})</TabsTrigger>
              <TabsTrigger value="stopped">Stopped ({{ stoppedCount }})</TabsTrigger>
            </TabsList>
          </Tabs>

          <div v-if="hasComposeStacks" class="flex items-center gap-1.5">
            <Tabs v-model="viewMode">
              <TabsList aria-label="Container grouping mode">
                <TabsTrigger value="grouped">Grouped</TabsTrigger>
                <TabsTrigger value="flat">Flat</TabsTrigger>
              </TabsList>
            </Tabs>
            <InfoDisclosure
              label="About stack grouping"
              short-text="Containers sharing a Docker Compose project label are grouped under collapsible stack rows."
              long-text="Grouped view organizes services by com.docker.compose.project so you can start, stop, or inspect multi-service stacks together. Switch to Flat to sort every container independently."
            />
          </div>
        </div>

        <SearchInput
          v-model="searchQuery"
          placeholder="Filter by name, stack, image, ID..."
          aria-label="Search containers"
          :match-count="filteredContainers.length"
          :total-count="containers.length"
          slash-focus
          class="w-full sm:w-80"
        />
      </div>

      <ErrorBanner v-if="error" class="shrink-0" :error="error" @retry="handleRetry" />

      <div
        v-if="!error || loading || containers.length > 0"
        class="flex min-h-0 flex-col overflow-hidden rounded-card border border-border bg-surface"
      >
        <div class="flex min-h-0 flex-col overflow-x-auto overflow-y-hidden dv-scroll">
          <div class="flex min-h-0 min-w-full flex-col">
            <div
              role="row"
              :class="[
                'grid h-9 shrink-0 items-center gap-2 border-b border-border bg-surface-muted/60 px-3',
                CONTAINER_GRID_CLASS,
              ]"
            >
              <div class="flex items-center justify-center">
                <Checkbox
                  :model-value="allSelected"
                  aria-label="Select all containers"
                  @update:model-value="toggleSelectAll"
                />
              </div>

              <button
                v-for="col in columns"
                :key="col.key"
                type="button"
                :class="[
                  'flex items-center gap-1 text-left transition-colors hover:text-fg cursor-pointer',
                  headerLabelClass,
                ]"
                @click="toggleSort(col.key)"
              >
                <span>{{ col.label }}</span>
                <ArrowUp
                  v-if="sortField === col.key && sortDirection === 'asc'"
                  class="h-3 w-3 text-accent"
                  aria-hidden="true"
                />
                <ArrowDown
                  v-else-if="sortField === col.key && sortDirection === 'desc'"
                  class="h-3 w-3 text-accent"
                  aria-hidden="true"
                />
              </button>

              <span :class="['hidden xl:block', headerLabelClass]">Ports</span>

              <button
                type="button"
                :class="[
                  'flex items-center gap-1 text-left transition-colors hover:text-fg cursor-pointer',
                  headerLabelClass,
                ]"
                @click="toggleSort('cpu')"
              >
                <span>CPU</span>
                <ArrowUp
                  v-if="sortField === 'cpu' && sortDirection === 'asc'"
                  class="h-3 w-3 text-accent"
                  aria-hidden="true"
                />
                <ArrowDown
                  v-else-if="sortField === 'cpu' && sortDirection === 'desc'"
                  class="h-3 w-3 text-accent"
                  aria-hidden="true"
                />
              </button>

              <button
                type="button"
                :class="[
                  'flex items-center gap-1 text-left transition-colors hover:text-fg cursor-pointer',
                  headerLabelClass,
                ]"
                @click="toggleSort('memory')"
              >
                <span>Memory</span>
                <ArrowUp
                  v-if="sortField === 'memory' && sortDirection === 'asc'"
                  class="h-3 w-3 text-accent"
                  aria-hidden="true"
                />
                <ArrowDown
                  v-else-if="sortField === 'memory' && sortDirection === 'desc'"
                  class="h-3 w-3 text-accent"
                  aria-hidden="true"
                />
              </button>

              <span :class="['text-right', headerLabelClass]">Actions</span>
            </div>

            <div v-if="loading" class="space-y-0">
              <div v-for="n in 6" :key="n" class="flex h-13 items-center px-3">
                <Skeleton class="h-9 w-full" />
              </div>
            </div>

            <EmptyState
              v-else-if="!serverStore.selectedServer"
              title="No server selected"
              description="Choose a server in the top bar to list its containers."
              :icon="ServerIcon"
            />

            <EmptyState
              v-else-if="!error && filteredContainers.length === 0"
              :title="containers.length === 0 ? 'No containers' : 'No containers match'"
              :description="
                containers.length === 0
                  ? 'This host has no containers yet.'
                  : 'Try a different state filter or search term.'
              "
              :icon="Box"
            >
              <Button
                v-if="containers.length > 0"
                variant="outline"
                size="sm"
                @click="resetFilters"
              >
                Clear filters
              </Button>
            </EmptyState>

            <div
              v-else
              ref="scrollContainerRef"
              role="grid"
              aria-label="Containers"
              class="min-h-0 overflow-y-auto dv-scroll"
            >
              <div :style="{ height: `${totalSize}px`, position: 'relative', width: '100%' }">
                <div
                  v-for="vRow in virtualRows"
                  :key="displayRows[vRow.index]!.key"
                  :ref="measureRow"
                  :data-index="vRow.index"
                  :data-row-index="vRow.index"
                  :style="{
                    position: 'absolute',
                    top: 0,
                    left: 0,
                    width: '100%',
                    transform: `translateY(${vRow.start}px)`,
                  }"
                >
                  <ContainerStackRow
                    v-if="displayRows[vRow.index]!.kind === 'stack'"
                    :project="
                      (displayRows[vRow.index] as Extract<DisplayContainerRow, { kind: 'stack' }>)
                        .project
                    "
                    :containers="
                      (displayRows[vRow.index] as Extract<DisplayContainerRow, { kind: 'stack' }>)
                        .containers
                    "
                    :running-count="
                      (displayRows[vRow.index] as Extract<DisplayContainerRow, { kind: 'stack' }>)
                        .runningCount
                    "
                    :total-count="
                      (displayRows[vRow.index] as Extract<DisplayContainerRow, { kind: 'stack' }>)
                        .totalCount
                    "
                    :cpu-percent="
                      (displayRows[vRow.index] as Extract<DisplayContainerRow, { kind: 'stack' }>)
                        .cpuPercent
                    "
                    :memory-used-bytes="
                      (displayRows[vRow.index] as Extract<DisplayContainerRow, { kind: 'stack' }>)
                        .memoryUsedBytes
                    "
                    :published-port-count="
                      (displayRows[vRow.index] as Extract<DisplayContainerRow, { kind: 'stack' }>)
                        .publishedPortCount
                    "
                    :expanded="
                      (displayRows[vRow.index] as Extract<DisplayContainerRow, { kind: 'stack' }>)
                        .expanded
                    "
                    :selection-state="
                      getStackSelectionState(
                        (displayRows[vRow.index] as Extract<DisplayContainerRow, { kind: 'stack' }>)
                          .project,
                      )
                    "
                    :focused="focusedIndex === vRow.index"
                    :busy="
                      isStackBusy(
                        (displayRows[vRow.index] as Extract<DisplayContainerRow, { kind: 'stack' }>)
                          .containers,
                      )
                    "
                    @toggle-expand="toggleStackExpanded"
                    @toggle-select="
                      toggleStackSelection(
                        (displayRows[vRow.index] as Extract<DisplayContainerRow, { kind: 'stack' }>)
                          .project,
                        $event,
                      )
                    "
                    @stack-action="handleStackAction"
                    @row-keydown="handleRowKeydown($event, vRow.index, displayRows[vRow.index]!)"
                  />
                  <ContainerRow
                    v-else
                    :container="
                      (
                        displayRows[vRow.index] as Extract<
                          DisplayContainerRow,
                          { kind: 'container' }
                        >
                      ).container
                    "
                    :indented="
                      (
                        displayRows[vRow.index] as Extract<
                          DisplayContainerRow,
                          { kind: 'container' }
                        >
                      ).indented
                    "
                    :selected="
                      selectedIds.has(
                        (
                          displayRows[vRow.index] as Extract<
                            DisplayContainerRow,
                            { kind: 'container' }
                          >
                        ).container.id,
                      )
                    "
                    :focused="focusedIndex === vRow.index"
                    :pending-action="
                      pendingActions[
                        (
                          displayRows[vRow.index] as Extract<
                            DisplayContainerRow,
                            { kind: 'container' }
                          >
                        ).container.id
                      ]
                    "
                    @toggle-select="
                      toggleSelection(
                        (
                          displayRows[vRow.index] as Extract<
                            DisplayContainerRow,
                            { kind: 'container' }
                          >
                        ).container.id,
                        $event,
                      )
                    "
                    @open-detail="openContainerDetail"
                    @open-logs="openContainerDetail($event, 'logs')"
                    @open-terminal="openContainerDetail($event, 'terminal')"
                    @action="handleAction"
                    @row-keydown="handleRowKeydown($event, vRow.index, displayRows[vRow.index]!)"
                  />
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
    </template>

    <RemoveContainerDialog
      :open="pendingRemoveTargets.length > 0"
      :containers="pendingRemoveTargets"
      :submitting="removing"
      @update:open="
        (open) => {
          if (!open) pendingRemoveTargets = [];
        }
      "
      @confirm="confirmRemove"
    />
  </div>
</template>
