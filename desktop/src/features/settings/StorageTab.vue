<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { AlertTriangle, HardDrive, Loader2, RefreshCw, Trash2 } from 'lucide-vue-next';
import Button from '@/components/ui/Button.vue';
import Dialog from '@/components/ui/Dialog.vue';
import ErrorBanner from '@/components/ui/ErrorBanner.vue';
import InfoDisclosure from '@/components/ui/InfoDisclosure.vue';
import Skeleton from '@/components/ui/Skeleton.vue';
import { clearHostMetricsHistory } from '@/composables/useMetrics';
import { getIpcClient, toAppError } from '@/services/tauri/client';
import type { AppError, StorageClearScope, StorageSummary } from '@/types/ipc';
import { formatBytes } from '@/utils/formatters';

const summary = ref<StorageSummary | null>(null);
const loading = ref(true);
const working = ref<string | null>(null);
const error = ref<AppError | null>(null);
const statusNotice = ref<string | null>(null);
const pendingClearScope = ref<StorageClearScope | null>(null);

const dialogMeta = computed(() => {
  switch (pendingClearScope.value) {
    case 'events':
      return {
        title: 'Clear Saved Events & Audit History',
        description:
          'Permanently delete persisted Docker events, connection history, and audit logs from this Mac.',
      };
    case 'logs':
      return {
        title: 'Clear Saved Container Logs',
        description: 'Permanently delete locally persisted container log lines from this Mac.',
      };
    default:
      return {
        title: 'Clear All Events & Container Logs',
        description:
          'Permanently delete all locally persisted Docker events, container logs, and audit history.',
      };
  }
});

const breakdownRows = computed(() => {
  const s = summary.value;
  if (!s) return [];
  return [
    {
      id: 'logs',
      label: 'Container Logs',
      detail: `${s.logsCount.toLocaleString()} lines retained`,
      bytes: s.logsBytes,
    },
    {
      id: 'events',
      label: 'Docker Events',
      detail: `${s.eventsCount.toLocaleString()} events retained`,
      bytes: s.eventsBytes,
    },
    {
      id: 'telemetry',
      label: 'Metrics & Container Stats Cache',
      detail: `${(s.metricsCount + s.statsCount).toLocaleString()} samples (1h window)`,
      bytes: s.metricsBytes + s.statsBytes,
    },
    {
      id: 'history',
      label: 'Connection & Audit History',
      detail: `${s.historyCount.toLocaleString()} records`,
      bytes: s.historyBytes,
    },
  ];
});

async function refreshSummary() {
  loading.value = summary.value === null;
  error.value = null;
  try {
    summary.value = await getIpcClient().storageSummary();
  } catch (err) {
    error.value = toAppError(err);
  } finally {
    loading.value = false;
  }
}

async function handleClearCache() {
  working.value = 'cache';
  error.value = null;
  statusNotice.value = null;
  try {
    summary.value = await getIpcClient().storageClearCache();
    clearHostMetricsHistory();
    statusNotice.value = 'Cleared telemetry cache and compacted local storage.';
  } catch (err) {
    error.value = toAppError(err);
  } finally {
    working.value = null;
  }
}

async function confirmClearHistory() {
  const scope = pendingClearScope.value;
  if (!scope) return;
  working.value = scope;
  error.value = null;
  statusNotice.value = null;
  try {
    summary.value = await getIpcClient().storageClearHistory(scope);
    pendingClearScope.value = null;
    statusNotice.value = 'Cleared stored history and compacted SQLite database.';
  } catch (err) {
    error.value = toAppError(err);
  } finally {
    working.value = null;
  }
}

onMounted(() => {
  void refreshSummary();
});
</script>

<template>
  <div class="space-y-4">
    <ErrorBanner v-if="error" :error="error" @retry="refreshSummary" />

    <div
      v-if="statusNotice"
      role="status"
      aria-live="polite"
      class="rounded-control border border-border bg-surface-muted px-3 py-2 text-2xs text-fg"
    >
      {{ statusNotice }}
    </div>

    <div v-if="loading" class="grid grid-cols-1 gap-3 sm:grid-cols-3">
      <Skeleton v-for="n in 3" :key="n" class="h-24 w-full" />
    </div>

    <template v-else-if="summary">
      <div
        class="grid grid-cols-1 gap-px overflow-hidden rounded-card border border-border bg-border sm:grid-cols-3"
      >
        <div class="bg-surface p-4">
          <div class="flex items-center justify-between gap-2">
            <span class="text-3xs font-semibold uppercase tracking-widest text-fg-subtle">
              Total App Storage
            </span>
            <HardDrive class="h-3.5 w-3.5 text-fg-subtle" aria-hidden="true" />
          </div>
          <p class="mt-1.5 font-mono text-2xl font-semibold tracking-tight text-fg tabular-nums">
            {{ formatBytes(summary.totalBytes) }}
          </p>
          <p class="mt-1 truncate font-mono text-2xs text-fg-subtle" :title="summary.dbPath">
            {{ summary.dbPath }}
          </p>
        </div>

        <div class="bg-surface p-4">
          <span class="text-3xs font-semibold uppercase tracking-widest text-fg-subtle">
            Local SQLite Database
          </span>
          <p class="mt-1.5 font-mono text-2xl font-semibold tracking-tight text-fg tabular-nums">
            {{ formatBytes(summary.dbBytes) }}
          </p>
          <p class="mt-1 text-2xs text-fg-subtle">Includes WAL journal & persisted history</p>
        </div>

        <div class="bg-surface p-4">
          <div class="flex items-center gap-1.5">
            <span class="text-3xs font-semibold uppercase tracking-widest text-fg-subtle">
              App Cache
            </span>
            <InfoDisclosure
              label="About app cache"
              short-text="Includes cached 1h chart samples and temporary webview files. Saved servers, credentials, and preferences are preserved when clearing."
            />
          </div>
          <p class="mt-1.5 font-mono text-2xl font-semibold tracking-tight text-fg tabular-nums">
            {{ formatBytes(summary.cacheBytes + summary.metricsBytes + summary.statsBytes) }}
          </p>
          <p class="mt-1 text-2xs text-fg-subtle">Telemetry samples & webview cache</p>
        </div>
      </div>

      <div class="overflow-hidden rounded-card border border-border bg-surface">
        <div class="flex items-center justify-between gap-2 border-b border-border px-4 py-3">
          <div>
            <h2 class="text-section font-semibold text-fg">Stored Data Breakdown</h2>
            <p class="mt-0.5 text-2xs text-fg-muted">
              Payload size recorded inside Hako local persistence.
            </p>
          </div>
          <Button
            variant="ghost"
            size="xs"
            :disabled="working !== null"
            aria-label="Refresh storage summary"
            @click="refreshSummary"
          >
            <RefreshCw
              :class="['h-3.5 w-3.5', working !== null && 'animate-spin']"
              aria-hidden="true"
            />
            Refresh
          </Button>
        </div>

        <div class="divide-y divide-border">
          <div
            v-for="row in breakdownRows"
            :key="row.id"
            class="flex items-center justify-between gap-4 px-4 py-3"
          >
            <div class="min-w-0">
              <p class="text-body font-medium text-fg">{{ row.label }}</p>
              <p class="mt-0.5 text-2xs text-fg-subtle">{{ row.detail }}</p>
            </div>
            <span class="shrink-0 font-mono text-meta font-semibold text-fg tabular-nums">
              {{ formatBytes(row.bytes) }}
            </span>
          </div>
        </div>
      </div>

      <div
        class="flex flex-wrap items-center justify-between gap-3 rounded-card border border-border bg-surface px-4 py-3.5"
      >
        <div class="min-w-0">
          <div class="flex items-center gap-1.5">
            <span class="text-body font-medium text-fg">Maintenance & Cleanup</span>
            <InfoDisclosure
              label="About storage cleanup"
              short-text="Compacts SQLite via VACUUM after deletion without touching saved servers, preferences, or pinned certificates."
            />
          </div>
          <p class="mt-0.5 text-2xs text-fg-muted">
            Free local disk space immediately while preserving server connections and keys.
          </p>
        </div>

        <div class="flex flex-wrap items-center gap-2">
          <Button
            variant="outline"
            size="sm"
            :disabled="working !== null"
            @click="handleClearCache"
          >
            <Loader2
              v-if="working === 'cache'"
              class="h-3.5 w-3.5 animate-spin"
              aria-hidden="true"
            />
            Clear Cache
          </Button>
          <Button
            variant="outline"
            size="sm"
            :disabled="working !== null"
            @click="pendingClearScope = 'logs'"
          >
            Clear Logs
          </Button>
          <Button
            variant="outline"
            size="sm"
            :disabled="working !== null"
            @click="pendingClearScope = 'events'"
          >
            Clear Events
          </Button>
          <Button
            variant="danger"
            size="sm"
            :disabled="working !== null"
            @click="pendingClearScope = 'all'"
          >
            <Trash2 class="h-3.5 w-3.5" aria-hidden="true" />
            Clear All History
          </Button>
        </div>
      </div>
    </template>

    <Dialog
      :open="pendingClearScope !== null"
      :title="dialogMeta.title"
      :description="dialogMeta.description"
      @update:open="
        (open) => {
          if (!open) pendingClearScope = null;
        }
      "
    >
      <div class="space-y-4 text-body text-fg">
        <div
          role="alert"
          class="flex items-start gap-2.5 rounded-control border border-danger-border bg-danger-soft px-3 py-2.5 text-meta text-danger"
        >
          <AlertTriangle class="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
          <p class="text-fg">
            This action permanently deletes the selected local records and runs SQLite cleanup.
            Saved server profiles and OS Keychain credentials remain intact.
          </p>
        </div>

        <div class="flex justify-end gap-2">
          <Button
            variant="ghost"
            size="sm"
            :disabled="working !== null"
            @click="pendingClearScope = null"
          >
            Cancel
          </Button>
          <Button
            variant="danger"
            size="sm"
            :disabled="working !== null"
            @click="confirmClearHistory"
          >
            <Loader2 v-if="working !== null" class="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
            Confirm Delete
          </Button>
        </div>
      </div>
    </Dialog>
  </div>
</template>
