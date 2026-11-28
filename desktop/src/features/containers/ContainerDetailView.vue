<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import {
  ArrowLeft,
  Loader2,
  Pause,
  Play,
  RotateCw,
  Square,
  TerminalSquare,
  Trash2,
} from 'lucide-vue-next';
import ContainerInspectTab from '@/components/containers/ContainerInspectTab.vue';
import ContainerOverviewTab from '@/components/containers/ContainerOverviewTab.vue';
import ContainerStatsTab from '@/components/containers/ContainerStatsTab.vue';
import RemoveContainerDialog from '@/components/containers/RemoveContainerDialog.vue';
import LogViewer from '@/components/logs/LogViewer.vue';
import ContainerTerminal from '@/components/terminal/ContainerTerminal.vue';
import Button from '@/components/ui/Button.vue';
import EmptyState from '@/components/ui/EmptyState.vue';
import ErrorBanner from '@/components/ui/ErrorBanner.vue';
import Skeleton from '@/components/ui/Skeleton.vue';
import StatusDot, { type StatusTone } from '@/components/ui/StatusDot.vue';
import Tabs from '@/components/ui/Tabs.vue';
import TabsContent from '@/components/ui/TabsContent.vue';
import TabsList from '@/components/ui/TabsList.vue';
import TabsTrigger from '@/components/ui/TabsTrigger.vue';
import { getIpcClient, toAppError } from '@/services/tauri/client';
import type { AppError, Container, ContainerActionType, ContainerDetails } from '@/types/ipc';

const route = useRoute();
const router = useRouter();

const serverId = computed(() => String(route.params.serverId ?? ''));
const containerId = computed(() => String(route.params.containerId ?? ''));

type DetailTab = 'overview' | 'logs' | 'terminal' | 'statistics' | 'inspect';
const VALID_TABS: readonly DetailTab[] = ['overview', 'logs', 'terminal', 'statistics', 'inspect'];

function parseTabQuery(raw: unknown): DetailTab {
  if (typeof raw === 'string' && VALID_TABS.includes(raw as DetailTab)) {
    return raw as DetailTab;
  }
  return 'overview';
}

const activeTab = ref<DetailTab>(parseTabQuery(route.query.tab));
const details = ref<ContainerDetails | null>(null);
const loading = ref(true);
const error = ref<AppError | null>(null);
const actionPending = ref<ContainerActionType | null>(null);
const announcement = ref('');
const removeDialogOpen = ref(false);

const statusTone = computed<StatusTone>(() => {
  switch (details.value?.state) {
    case 'running':
      return 'success';
    case 'paused':
    case 'restarting':
      return 'warning';
    case 'dead':
      return 'danger';
    default:
      return 'neutral';
  }
});

async function loadDetails(silent = false) {
  if (!serverId.value || !containerId.value) return;
  if (!silent) {
    loading.value = true;
  }
  error.value = null;
  try {
    details.value = await getIpcClient().containerInspect(serverId.value, containerId.value);
  } catch (err) {
    error.value = toAppError(err, serverId.value);
    if (!silent) {
      details.value = null;
    }
  } finally {
    if (!silent) {
      loading.value = false;
    }
  }
}

watch(
  [serverId, containerId],
  () => {
    activeTab.value = parseTabQuery(route.query.tab);
    void loadDetails();
  },
  { immediate: true },
);

watch(
  () => route.query.tab,
  (nextTab) => {
    const parsed = parseTabQuery(nextTab);
    if (parsed !== activeTab.value) {
      activeTab.value = parsed;
    }
  },
);

watch(activeTab, (tab) => {
  if (parseTabQuery(route.query.tab) !== tab) {
    void router.replace({
      query: { ...route.query, tab: tab === 'overview' ? undefined : tab },
    });
  }
});

async function startAndOpenShell() {
  await triggerAction('start');
}

async function triggerAction(action: ContainerActionType, force = false) {
  if (!details.value) return;
  const previous = { ...details.value };
  actionPending.value = action;
  error.value = null;
  announcement.value = `Running ${action} on ${details.value.name}...`;

  if (action === 'start' || action === 'unpause') {
    details.value = { ...details.value, state: 'running', status: 'Starting...' };
  } else if (action === 'stop') {
    details.value = { ...details.value, state: 'exited', status: 'Stopping...' };
  } else if (action === 'pause') {
    details.value = { ...details.value, state: 'paused', status: 'Pausing...' };
  } else if (action === 'restart') {
    details.value = { ...details.value, state: 'restarting', status: 'Restarting...' };
  }

  try {
    await getIpcClient().containerAction(serverId.value, containerId.value, action, { force });
    if (action === 'remove') {
      announcement.value = `Container ${previous.name} removed.`;
      await router.push('/containers');
      return;
    }
    await loadDetails(true);
    announcement.value = `Container ${previous.name} ${action} succeeded.`;
  } catch (err) {
    details.value = previous;
    const appErr = toAppError(err, serverId.value);
    error.value = appErr;
    announcement.value = `Failed to ${action}: ${appErr.message}`;
  } finally {
    actionPending.value = null;
  }
}

const removeTargetAsList = computed<Container[]>(() =>
  details.value
    ? [
        {
          id: details.value.id,
          name: details.value.name,
          image: details.value.image,
          state: details.value.state,
          status: details.value.status,
          cpuPercent: 0,
          memoryUsedBytes: 0,
          memoryLimitBytes: 0,
          ports: details.value.ports,
          createdAt: details.value.createdAt,
        },
      ]
    : [],
);
</script>

<template>
  <div class="flex min-h-0 flex-1 flex-col gap-5">
    <div class="sr-only" aria-live="polite" aria-atomic="true">
      {{ announcement }}
    </div>

    <div class="flex shrink-0 flex-wrap items-start justify-between gap-4">
      <div class="flex min-w-0 items-start gap-2.5">
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label="Back to containers"
          class="mt-0.5 text-fg-muted"
          @click="router.push('/containers')"
        >
          <ArrowLeft class="h-4 w-4" aria-hidden="true" />
        </Button>

        <div v-if="loading" class="space-y-2">
          <Skeleton class="h-6 w-52" />
          <Skeleton class="h-3.5 w-72" />
        </div>

        <div v-else-if="details" class="min-w-0">
          <div class="flex flex-wrap items-center gap-2.5">
            <h1 class="truncate text-page-title font-semibold tracking-tight text-fg">
              {{ details.name }}
            </h1>
            <StatusDot
              :tone="statusTone"
              :pulse="Boolean(actionPending)"
              class="text-2xs text-fg-muted"
            >
              {{ actionPending ? `${actionPending}...` : details.state }}
            </StatusDot>
          </div>
          <p class="mt-1 truncate font-mono text-2xs text-fg-subtle">
            {{ details.image }} · {{ details.id.slice(0, 12) }}
          </p>
        </div>
      </div>

      <div v-if="details" class="flex flex-wrap items-center gap-2">
        <Button
          v-if="details.state === 'paused'"
          size="sm"
          :disabled="actionPending !== null"
          @click="triggerAction('unpause')"
        >
          <Play class="h-3.5 w-3.5" aria-hidden="true" />
          Unpause
        </Button>
        <Button
          v-else-if="details.state !== 'running'"
          size="sm"
          :disabled="actionPending !== null"
          @click="triggerAction('start')"
        >
          <Play class="h-3.5 w-3.5" aria-hidden="true" />
          Start
        </Button>
        <Button
          v-if="details.state === 'running'"
          variant="outline"
          size="sm"
          :disabled="actionPending !== null"
          @click="triggerAction('pause')"
        >
          <Pause class="h-3.5 w-3.5" aria-hidden="true" />
          Pause
        </Button>
        <Button
          v-if="details.state === 'running'"
          size="sm"
          :disabled="actionPending !== null"
          @click="triggerAction('stop')"
        >
          <Square class="h-3.5 w-3.5" aria-hidden="true" />
          Stop
        </Button>
        <Button
          v-if="details.state === 'running' || details.state === 'paused'"
          variant="outline"
          size="sm"
          :disabled="actionPending !== null"
          @click="triggerAction('restart')"
        >
          <RotateCw class="h-3.5 w-3.5" aria-hidden="true" />
          Restart
        </Button>
        <Button
          variant="ghost"
          size="sm"
          :disabled="actionPending !== null"
          class="text-danger hover:bg-danger-soft"
          @click="removeDialogOpen = true"
        >
          <Trash2 class="h-3.5 w-3.5" aria-hidden="true" />
          Remove
        </Button>
      </div>
    </div>

    <ErrorBanner v-if="error" class="shrink-0" :error="error" @retry="loadDetails()" />

    <div v-if="loading" class="space-y-4">
      <Skeleton class="h-9 w-96" />
      <div class="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <Skeleton class="h-60 w-full" />
        <Skeleton class="h-60 w-full" />
      </div>
    </div>

    <Tabs v-else-if="details" v-model="activeTab" class="min-h-0 w-full flex-1">
      <TabsList aria-label="Container detail sections" class="shrink-0">
        <TabsTrigger value="overview">Overview</TabsTrigger>
        <TabsTrigger value="logs">Logs</TabsTrigger>
        <TabsTrigger value="terminal">Terminal</TabsTrigger>
        <TabsTrigger value="statistics">Statistics</TabsTrigger>
        <TabsTrigger value="inspect">Inspect</TabsTrigger>
      </TabsList>

      <TabsContent value="overview" scrollable>
        <ContainerOverviewTab :details="details" />
      </TabsContent>

      <TabsContent value="logs" fill-height>
        <LogViewer fill-height :server-id="serverId" :container-id="containerId" />
      </TabsContent>

      <TabsContent value="terminal" fill-height>
        <div
          v-if="details.state !== 'running' || actionPending === 'start'"
          class="rounded-card border border-border bg-surface"
        >
          <EmptyState
            title="Container is stopped"
            description="Container is stopped — start it to open an interactive shell."
            :icon="TerminalSquare"
          >
            <Button size="sm" :disabled="actionPending !== null" @click="startAndOpenShell">
              <Loader2
                v-if="actionPending === 'start'"
                class="h-3.5 w-3.5 animate-spin"
                aria-hidden="true"
              />
              <Play v-else class="h-3.5 w-3.5" aria-hidden="true" />
              {{ actionPending === 'start' ? 'Starting...' : 'Start & Open Shell' }}
            </Button>
          </EmptyState>
        </div>
        <ContainerTerminal
          v-else
          fill-height
          :server-id="serverId"
          :container-id="containerId"
          :container-name="details.name"
        />
      </TabsContent>

      <TabsContent value="statistics" scrollable>
        <ContainerStatsTab :server-id="serverId" :container-id="containerId" />
      </TabsContent>

      <TabsContent value="inspect" scrollable>
        <ContainerInspectTab :details="details" />
      </TabsContent>
    </Tabs>

    <RemoveContainerDialog
      :open="removeDialogOpen"
      :containers="removeTargetAsList"
      :submitting="actionPending === 'remove'"
      @update:open="removeDialogOpen = $event"
      @confirm="
        (force) => {
          removeDialogOpen = false;
          void triggerAction('remove', force);
        }
      "
    />
  </div>
</template>
