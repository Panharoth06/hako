import { computed, ref } from 'vue';
import { useSwrResource } from '@/composables/useSwrResource';
import { getIpcClient, toAppError } from '@/services/tauri/client';
import { useContainerStore } from '@/stores/container';
import type { Container, ContainerActionType, ContainerStatsFrame } from '@/types/ipc';

export type ContainerSortField = 'name' | 'image' | 'state' | 'cpu' | 'memory' | 'created';
export type ContainerStateFilter = 'all' | 'running' | 'stopped';
export type ContainerViewMode = 'grouped' | 'flat';

export type DisplayContainerRow =
  | {
      kind: 'stack';
      key: string;
      project: string;
      containers: Container[];
      runningCount: number;
      totalCount: number;
      cpuPercent: number;
      memoryUsedBytes: number;
      publishedPortCount: number;
      expanded: boolean;
    }
  | {
      kind: 'container';
      key: string;
      container: Container;
      indented: boolean;
    };

function optimisticStateForAction(current: Container, action: ContainerActionType): Container {
  switch (action) {
    case 'start':
    case 'unpause':
      return { ...current, state: 'running', status: 'Starting...' };
    case 'stop':
      return { ...current, state: 'exited', status: 'Stopping...', cpuPercent: 0 };
    case 'restart':
      return { ...current, state: 'restarting', status: 'Restarting...' };
    case 'pause':
      return { ...current, state: 'paused', status: 'Pausing...' };
    case 'remove':
      return { ...current, status: 'Removing...' };
  }
}

export function useContainers(
  serverIdGetter: () => string | null | undefined,
  statsByContainerGetter?: () => Record<string, ContainerStatsFrame>,
) {
  const containerStore = useContainerStore();
  const announcement = ref('');
  const searchQuery = ref('');
  const stateFilter = ref<ContainerStateFilter>('all');
  const viewMode = ref<ContainerViewMode>('grouped');
  const sortField = ref<ContainerSortField>('name');
  const sortDirection = ref<'asc' | 'desc'>('asc');
  const selectedIds = ref<Set<string>>(new Set());
  const collapsedStacks = ref<Set<string>>(new Set());
  const pendingActions = ref<Record<string, ContainerActionType>>({});
  let lastLoadedServerId: string | null | undefined = null;

  const {
    items: containers,
    loading,
    refreshing,
    error,
    refresh: swrRefresh,
  } = useSwrResource<Container>({
    serverIdGetter,
    readCache: (sid) => containerStore.containersByServer[sid],
    writeCache: (sid, list) => containerStore.setContainersForServer(sid, list),
    fetchList: (sid) => getIpcClient().containerList(sid),
  });

  const resolvedContainers = computed<Container[]>(() => {
    const statsMap = statsByContainerGetter?.();
    if (!statsMap) return containers.value;
    return containers.value.map((ctr) => {
      if (ctr.state !== 'running' && ctr.state !== 'paused') {
        return ctr;
      }
      const frame = statsMap[ctr.id];
      if (!frame) return ctr;
      return {
        ...ctr,
        cpuPercent: frame.cpuPercent,
        memoryUsedBytes: frame.memoryUsedBytes,
        memoryLimitBytes: frame.memoryLimitBytes,
      };
    });
  });

  const filteredContainers = computed<Container[]>(() => {
    const q = searchQuery.value.trim().toLowerCase();
    const list = resolvedContainers.value.filter((c) => {
      if (stateFilter.value === 'running' && c.state !== 'running') return false;
      if (stateFilter.value === 'stopped' && c.state === 'running') return false;
      if (!q) return true;
      return (
        c.name.toLowerCase().includes(q) ||
        c.image.toLowerCase().includes(q) ||
        c.id.toLowerCase().includes(q) ||
        Boolean(c.composeProject?.toLowerCase().includes(q)) ||
        Boolean(c.composeService?.toLowerCase().includes(q))
      );
    });

    const dir = sortDirection.value === 'asc' ? 1 : -1;
    return [...list].sort((a, b) => {
      switch (sortField.value) {
        case 'name':
          return a.name.localeCompare(b.name) * dir;
        case 'image':
          return a.image.localeCompare(b.image) * dir;
        case 'state':
          return a.state.localeCompare(b.state) * dir;
        case 'cpu':
          return (a.cpuPercent - b.cpuPercent) * dir;
        case 'memory':
          return (a.memoryUsedBytes - b.memoryUsedBytes) * dir;
        case 'created':
          return (Date.parse(a.createdAt) - Date.parse(b.createdAt)) * dir;
      }
    });
  });

  const hasComposeStacks = computed(() =>
    containers.value.some((c) => Boolean(c.composeProject?.trim())),
  );

  const displayRows = computed<DisplayContainerRow[]>(() => {
    const items = filteredContainers.value;
    if (viewMode.value === 'flat' || !items.some((c) => Boolean(c.composeProject?.trim()))) {
      return items.map((container) => ({
        kind: 'container',
        key: container.id,
        container,
        indented: false,
      }));
    }

    const grouped = new Map<string, Container[]>();
    const standalone: Container[] = [];
    for (const item of items) {
      const project = item.composeProject?.trim();
      if (project) {
        const list = grouped.get(project) ?? [];
        list.push(item);
        grouped.set(project, list);
      } else {
        standalone.push(item);
      }
    }

    const forceExpand = searchQuery.value.trim().length > 0;
    const dir = sortDirection.value === 'asc' ? 1 : -1;

    const stacks = [...grouped.entries()]
      .map(([project, stackContainers]) => {
        const runningCount = stackContainers.filter((c) => c.state === 'running').length;
        const cpuPercent = Number(
          stackContainers.reduce((acc, c) => acc + c.cpuPercent, 0).toFixed(1),
        );
        const memoryUsedBytes = stackContainers.reduce((acc, c) => acc + c.memoryUsedBytes, 0);
        const publishedPortCount = stackContainers.reduce(
          (acc, c) => acc + c.ports.filter((p) => Boolean(p.publicPort)).length,
          0,
        );
        const expanded = forceExpand || !collapsedStacks.value.has(project);
        return {
          kind: 'stack' as const,
          key: `stack:${project}`,
          project,
          containers: stackContainers,
          runningCount,
          totalCount: stackContainers.length,
          cpuPercent,
          memoryUsedBytes,
          publishedPortCount,
          expanded,
        };
      })
      .sort((a, b) => {
        switch (sortField.value) {
          case 'cpu':
            return (a.cpuPercent - b.cpuPercent) * dir;
          case 'memory':
            return (a.memoryUsedBytes - b.memoryUsedBytes) * dir;
          case 'state':
            return (a.runningCount - b.runningCount) * dir;
          default:
            return a.project.localeCompare(b.project) * dir;
        }
      });

    const rows: DisplayContainerRow[] = [];
    for (const stack of stacks) {
      rows.push(stack);
      if (stack.expanded) {
        for (const container of stack.containers) {
          rows.push({
            kind: 'container',
            key: container.id,
            container,
            indented: true,
          });
        }
      }
    }
    for (const container of standalone) {
      rows.push({
        kind: 'container',
        key: container.id,
        container,
        indented: false,
      });
    }
    return rows;
  });

  function toggleStackExpanded(project: string, force?: boolean) {
    const next = new Set(collapsedStacks.value);
    const shouldExpand = force !== undefined ? force : next.has(project);
    if (shouldExpand) {
      next.delete(project);
    } else {
      next.add(project);
    }
    collapsedStacks.value = next;
  }

  function getStackSelectionState(project: string): boolean | 'indeterminate' {
    const stackContainers = filteredContainers.value.filter(
      (c) => c.composeProject?.trim() === project,
    );
    if (stackContainers.length === 0) return false;
    const selectedCount = stackContainers.filter((c) => selectedIds.value.has(c.id)).length;
    if (selectedCount === 0) return false;
    if (selectedCount === stackContainers.length) return true;
    return 'indeterminate';
  }

  function toggleStackSelection(project: string, checked: boolean) {
    const next = new Set(selectedIds.value);
    for (const ctr of filteredContainers.value) {
      if (ctr.composeProject?.trim() === project) {
        if (checked) {
          next.add(ctr.id);
        } else {
          next.delete(ctr.id);
        }
      }
    }
    selectedIds.value = next;
  }

  function toggleSort(field: ContainerSortField) {
    if (sortField.value === field) {
      sortDirection.value = sortDirection.value === 'asc' ? 'desc' : 'asc';
    } else {
      sortField.value = field;
      sortDirection.value = 'asc';
    }
  }

  function toggleSelection(containerId: string, checked: boolean) {
    const next = new Set(selectedIds.value);
    if (checked) {
      next.add(containerId);
    } else {
      next.delete(containerId);
    }
    selectedIds.value = next;
  }

  function toggleSelectAll(checked: boolean) {
    if (!checked) {
      selectedIds.value = new Set();
      return;
    }
    selectedIds.value = new Set(filteredContainers.value.map((c) => c.id));
  }

  async function refreshContainers() {
    const serverId = serverIdGetter();
    if (serverId !== lastLoadedServerId) {
      selectedIds.value = new Set();
      lastLoadedServerId = serverId;
    }
    await swrRefresh();
    if (serverId) {
      const validIds = new Set(containers.value.map((c) => c.id));
      const pruned = new Set([...selectedIds.value].filter((id) => validIds.has(id)));
      if (pruned.size !== selectedIds.value.size) {
        selectedIds.value = pruned;
      }
    }
  }

  async function runAction(
    containerId: string,
    action: ContainerActionType,
    options?: { force?: boolean },
  ): Promise<boolean> {
    const serverId = serverIdGetter();
    if (!serverId) return false;

    const previousSnapshot = containers.value.map((c) => ({ ...c }));
    const target = containers.value.find((c) => c.id === containerId);
    const label = target?.name ?? containerId.slice(0, 12);

    error.value = null;
    pendingActions.value = { ...pendingActions.value, [containerId]: action };
    announcement.value = `Running ${action} on ${label}...`;

    // Optimistic state update
    if (action === 'remove') {
      containers.value = containers.value.filter((c) => c.id !== containerId);
    } else {
      containers.value = containers.value.map((c) =>
        c.id === containerId ? optimisticStateForAction(c, action) : c,
      );
    }

    try {
      await getIpcClient().containerAction(serverId, containerId, action, options);
      if (action === 'remove') {
        const nextSel = new Set(selectedIds.value);
        nextSel.delete(containerId);
        selectedIds.value = nextSel;
        containerStore.setContainersForServer(serverId, containers.value);
      } else {
        const nextList = await getIpcClient().containerList(serverId);
        containers.value = nextList;
        containerStore.setContainersForServer(serverId, nextList);
      }
      announcement.value = `Container ${label} ${action} succeeded.`;
      return true;
    } catch (err) {
      // Roll back optimistic state on error
      containers.value = previousSnapshot;
      const appErr = toAppError(err, serverId);
      error.value = appErr;
      announcement.value = `Failed to ${action} container ${label}: ${appErr.message}`;
      return false;
    } finally {
      const nextPending = { ...pendingActions.value };
      delete nextPending[containerId];
      pendingActions.value = nextPending;
    }
  }

  async function runBulkAction(
    containerIds: string[],
    action: ContainerActionType,
    options?: { force?: boolean },
  ): Promise<void> {
    for (const id of containerIds) {
      await runAction(id, action, options);
    }
  }

  async function runStackAction(
    project: string,
    action: 'start' | 'stop' | 'restart',
  ): Promise<void> {
    const stackContainers = containers.value.filter((c) => c.composeProject?.trim() === project);
    const eligible = stackContainers.filter((c) => {
      if (action === 'start') return c.state !== 'running' && c.state !== 'paused';
      if (action === 'stop') return c.state === 'running';
      return c.state === 'running' || c.state === 'paused';
    });
    if (eligible.length === 0) return;
    await runBulkAction(
      eligible.map((c) => c.id),
      action,
    );
    announcement.value = `Stack ${project} ${action} completed.`;
  }

  return {
    containers,
    filteredContainers,
    displayRows,
    hasComposeStacks,
    viewMode,
    collapsedStacks,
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
  };
}
