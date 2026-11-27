<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { PopoverContent, PopoverPortal, PopoverRoot, PopoverTrigger } from 'reka-ui';
import {
  Check,
  ChevronsUpDown,
  KeyRound,
  Layers,
  Plus,
  Search,
  Server as ServerIcon,
  ShieldAlert,
  Terminal,
} from 'lucide-vue-next';
import Badge from '@/components/ui/Badge.vue';
import StatusDot, { type StatusTone } from '@/components/ui/StatusDot.vue';
import { cn } from '@/lib/utils';
import { useConnectionStore } from '@/stores/connection';
import { useServerStore } from '@/stores/server';

const route = useRoute();
const router = useRouter();
const serverStore = useServerStore();
const connectionStore = useConnectionStore();

const open = ref(false);
const query = ref('');
const highlightedIndex = ref(0);
const searchInputRef = ref<HTMLInputElement | null>(null);

function toneForSeverity(severity: 'success' | 'warning' | 'danger' | 'neutral'): StatusTone {
  return severity;
}

const isOverviewRoute = computed(() => route.path === '/' || route.name === 'overview');
const isAllServersActive = computed(
  () =>
    isOverviewRoute.value && serverStore.overviewScope === 'all' && serverStore.servers.length > 0,
);

const onlineServerCount = computed(
  () => serverStore.servers.filter((srv) => connectionStore.isConnected(srv.id)).length,
);

const activeServer = computed(() => serverStore.selectedServer);
const activeMeta = computed(() =>
  activeServer.value ? connectionStore.getDisplayMeta(activeServer.value.id) : null,
);

const isPending = computed(
  () =>
    activeMeta.value?.state === 'CONNECTING' ||
    activeMeta.value?.state === 'AUTHENTICATING' ||
    activeMeta.value?.state === 'RECONNECTING',
);

const isSecurityAlert = computed(
  () =>
    activeMeta.value?.state === 'CERTIFICATE_INVALID' || activeMeta.value?.state === 'UNAUTHORIZED',
);

const showAllServersOption = computed(() => {
  if (serverStore.servers.length === 0) return false;
  const q = query.value.trim().toLowerCase();
  if (!q) return true;
  return 'all servers fleet'.includes(q);
});

const filteredServers = computed(() => {
  const q = query.value.trim().toLowerCase();
  if (!q) return serverStore.servers;
  return serverStore.servers.filter(
    (srv) =>
      srv.name.toLowerCase().includes(q) ||
      srv.host.toLowerCase().includes(q) ||
      srv.transportMode.toLowerCase().includes(q),
  );
});

const totalOptionCount = computed(
  () => (showAllServersOption.value ? 1 : 0) + filteredServers.value.length,
);

watch(open, async (isOpen) => {
  if (isOpen) {
    query.value = '';
    if (isAllServersActive.value) {
      highlightedIndex.value = 0;
    } else {
      const offset = showAllServersOption.value ? 1 : 0;
      const activeIdx = filteredServers.value.findIndex((s) => s.id === activeServer.value?.id);
      highlightedIndex.value = activeIdx >= 0 ? activeIdx + offset : 0;
    }
    await nextTick();
    searchInputRef.value?.focus();
  }
});

watch(query, () => {
  highlightedIndex.value = 0;
});

function selectAllServers() {
  serverStore.setOverviewScope('all');
  open.value = false;
  if (!isOverviewRoute.value) {
    void router.push('/');
  }
}

function selectServer(serverId: string) {
  serverStore.selectServer(serverId);
  serverStore.setOverviewScope('single');
  open.value = false;
}

function goToServers() {
  open.value = false;
  void router.push('/servers');
}

function handleKeydown(event: KeyboardEvent) {
  const count = totalOptionCount.value;
  if (count === 0) return;
  switch (event.key) {
    case 'ArrowDown':
      event.preventDefault();
      highlightedIndex.value = (highlightedIndex.value + 1) % count;
      break;
    case 'ArrowUp':
      event.preventDefault();
      highlightedIndex.value = (highlightedIndex.value - 1 + count) % count;
      break;
    case 'Home':
      event.preventDefault();
      highlightedIndex.value = 0;
      break;
    case 'End':
      event.preventDefault();
      highlightedIndex.value = count - 1;
      break;
    case 'Enter': {
      event.preventDefault();
      if (showAllServersOption.value && highlightedIndex.value === 0) {
        selectAllServers();
        return;
      }
      const serverIdx = highlightedIndex.value - (showAllServersOption.value ? 1 : 0);
      const target = filteredServers.value[serverIdx];
      if (target) {
        selectServer(target.id);
      }
      break;
    }
  }
}
</script>

<template>
  <PopoverRoot v-model:open="open">
    <div class="flex min-w-0 items-center gap-2">
      <PopoverTrigger as-child>
        <button
          type="button"
          role="combobox"
          aria-label="Active server"
          :aria-expanded="open"
          aria-haspopup="listbox"
          class="inline-flex min-h-8.5 min-w-0 max-w-full items-center gap-2.5 rounded-control border border-border bg-surface px-2.5 py-1 text-left text-body text-fg hover:border-border-strong hover:bg-surface-muted/60 transition-colors cursor-pointer"
        >
          <template v-if="isAllServersActive">
            <Layers class="h-3.5 w-3.5 shrink-0 text-fg-muted" aria-hidden="true" />
            <span class="truncate font-medium text-fg">All Servers</span>
            <span
              class="hidden items-center gap-1 rounded-badge border border-border bg-surface-muted px-1.5 py-0.5 font-mono text-3xs text-fg-muted md:inline-flex"
            >
              {{ onlineServerCount }}/{{ serverStore.servers.length }} online
            </span>
          </template>

          <template v-else>
            <StatusDot
              v-if="activeServer && activeMeta"
              :tone="toneForSeverity(activeMeta.severity)"
              :pulse="isPending"
            />
            <ServerIcon v-else class="h-3.5 w-3.5 shrink-0 text-fg-subtle" aria-hidden="true" />

            <span v-if="activeServer" class="truncate font-medium text-fg">
              {{ activeServer.name }}
            </span>
            <span v-else class="truncate text-fg-muted">Select server</span>

            <span
              v-if="activeServer"
              class="hidden items-center gap-1 rounded-badge border border-border bg-surface-muted px-1.5 py-0.5 font-mono text-3xs text-fg-muted md:inline-flex"
            >
              {{ activeServer.transportMode.toUpperCase() }}
              <span class="text-fg-subtle" aria-hidden="true">·</span>
              {{ activeServer.host }}
            </span>
          </template>

          <ChevronsUpDown class="ml-0.5 h-3.5 w-3.5 shrink-0 text-fg-subtle" aria-hidden="true" />
        </button>
      </PopoverTrigger>

      <div
        v-if="isAllServersActive"
        class="hidden shrink-0 items-center gap-1.5 sm:flex"
        aria-live="polite"
      >
        <Badge :variant="onlineServerCount > 0 ? 'success' : 'secondary'"> Fleet </Badge>
      </div>

      <div
        v-else-if="activeMeta && activeServer"
        class="hidden shrink-0 items-center gap-1.5 sm:flex"
        aria-live="polite"
      >
        <Badge
          :variant="
            activeMeta.severity === 'success'
              ? 'success'
              : activeMeta.severity === 'warning'
                ? 'warning'
                : activeMeta.severity === 'danger'
                  ? 'danger'
                  : 'secondary'
          "
        >
          <ShieldAlert v-if="isSecurityAlert" class="h-3 w-3" aria-hidden="true" />
          <span>{{ activeMeta.label }}</span>
        </Badge>
      </div>
    </div>

    <PopoverPortal>
      <PopoverContent
        align="start"
        :side-offset="6"
        class="z-50 w-80 overflow-hidden rounded-panel border border-border-strong bg-surface-elevated text-fg shadow-menu focus:outline-none"
        @keydown="handleKeydown"
      >
        <div class="border-b border-border p-2">
          <div class="relative">
            <Search
              class="pointer-events-none absolute left-2.5 top-2.5 h-3.5 w-3.5 text-fg-subtle"
              aria-hidden="true"
            />
            <input
              ref="searchInputRef"
              v-model="query"
              type="text"
              placeholder="Switch server..."
              aria-label="Filter servers"
              class="h-8 w-full rounded-control border border-border bg-surface pl-8 pr-2.5 text-meta text-fg placeholder:text-fg-subtle focus-visible:border-accent focus-visible:outline-none"
            />
          </div>
        </div>

        <div
          role="listbox"
          aria-label="Registered servers"
          class="max-h-64 overflow-y-auto p-1.5 dv-scroll"
        >
          <p v-if="totalOptionCount === 0" class="px-2.5 py-5 text-center text-meta text-fg-muted">
            No matching servers.
          </p>

          <button
            v-if="showAllServersOption"
            type="button"
            role="option"
            :aria-selected="isAllServersActive"
            :class="
              cn(
                'flex w-full items-center justify-between gap-2.5 rounded-control px-2.5 py-2 text-left transition-colors cursor-pointer',
                highlightedIndex === 0 ? 'bg-surface-muted' : 'hover:bg-surface-muted/70',
              )
            "
            @mouseenter="highlightedIndex = 0"
            @click="selectAllServers"
          >
            <div class="min-w-0 flex-1">
              <div class="flex items-center gap-2">
                <Layers class="h-3.5 w-3.5 shrink-0 text-fg-muted" aria-hidden="true" />
                <span class="truncate text-body font-medium text-fg">All Servers</span>
              </div>
              <p class="mt-0.5 truncate pl-5.5 text-2xs text-fg-subtle">
                Fleet overview across {{ serverStore.servers.length }}
                {{ serverStore.servers.length === 1 ? 'server' : 'servers' }}
              </p>
            </div>

            <div class="flex shrink-0 items-center gap-2">
              <span
                class="rounded-badge border border-border bg-surface px-1.5 py-0.5 font-mono text-3xs text-fg-muted"
              >
                {{ onlineServerCount }}/{{ serverStore.servers.length }}
              </span>
              <Check v-if="isAllServersActive" class="h-3.5 w-3.5 text-accent" aria-hidden="true" />
              <span v-else class="w-3.5" aria-hidden="true" />
            </div>
          </button>

          <div
            v-if="showAllServersOption && filteredServers.length > 0"
            class="my-1 border-t border-border"
            aria-hidden="true"
          />

          <button
            v-for="(srv, idx) in filteredServers"
            :key="srv.id"
            type="button"
            role="option"
            :aria-selected="!isAllServersActive && activeServer?.id === srv.id"
            :class="
              cn(
                'flex w-full items-center justify-between gap-2.5 rounded-control px-2.5 py-2 text-left transition-colors cursor-pointer',
                highlightedIndex === idx + (showAllServersOption ? 1 : 0)
                  ? 'bg-surface-muted'
                  : 'hover:bg-surface-muted/70',
              )
            "
            @mouseenter="highlightedIndex = idx + (showAllServersOption ? 1 : 0)"
            @click="selectServer(srv.id)"
          >
            <div class="min-w-0 flex-1">
              <div class="flex items-center gap-2">
                <StatusDot
                  :tone="toneForSeverity(connectionStore.getDisplayMeta(srv.id).severity)"
                />
                <span class="truncate text-body font-medium text-fg">{{ srv.name }}</span>
              </div>
              <div class="mt-0.5 flex items-center gap-1.5 pl-4 text-2xs text-fg-subtle">
                <Terminal
                  v-if="srv.transportMode === 'ssh'"
                  class="h-3 w-3 shrink-0"
                  aria-hidden="true"
                />
                <KeyRound v-else class="h-3 w-3 shrink-0" aria-hidden="true" />
                <span class="truncate font-mono">{{ srv.host }}:{{ srv.port }}</span>
              </div>
            </div>

            <div class="flex shrink-0 items-center gap-2">
              <span
                class="rounded-badge border border-border bg-surface px-1.5 py-0.5 font-mono text-3xs uppercase text-fg-muted"
              >
                {{ srv.transportMode }}
              </span>
              <Check
                v-if="!isAllServersActive && activeServer?.id === srv.id"
                class="h-3.5 w-3.5 text-accent"
                aria-hidden="true"
              />
              <span v-else class="w-3.5" aria-hidden="true" />
            </div>
          </button>
        </div>

        <div class="border-t border-border bg-surface-muted/50 p-1.5">
          <button
            type="button"
            class="flex w-full items-center gap-2 rounded-control px-2.5 py-1.5 text-meta font-medium text-fg-muted hover:bg-surface hover:text-fg transition-colors cursor-pointer"
            @click="goToServers"
          >
            <Plus class="h-3.5 w-3.5 text-accent" aria-hidden="true" />
            <span>Manage or add servers</span>
          </button>
        </div>
      </PopoverContent>
    </PopoverPortal>
  </PopoverRoot>
</template>
