<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import {
  Box,
  CornerDownLeft,
  ScrollText,
  Search,
  Server as ServerIcon,
  TerminalSquare,
  X,
} from 'lucide-vue-next';
import Dialog from '@/components/ui/Dialog.vue';
import Input from '@/components/ui/Input.vue';
import Kbd from '@/components/ui/Kbd.vue';
import StatusDot, { type StatusTone } from '@/components/ui/StatusDot.vue';
import { APP_NAV_ITEMS, type NavItem } from '@/lib/navigation';
import { getIpcClient } from '@/services/tauri/client';
import { useConnectionStore } from '@/stores/connection';
import { useContainerStore } from '@/stores/container';
import { useServerStore } from '@/stores/server';
import type { ContainerState } from '@/types/ipc';

type PaletteScope = 'all' | 'containers' | 'servers' | 'pages';

interface CommandEntry {
  id: string;
  group: 'Recent' | 'Containers' | 'Servers' | 'Pages';
  kind: 'nav' | 'server' | 'container';
  icon: NavItem['icon'];
  label: string;
  hint: string;
  keywords: string;
  tone?: StatusTone;
  run: () => void;
  openLogs?: () => void;
  openTerminal?: () => void;
}

interface HighlightSegment {
  text: string;
  match: boolean;
}

const props = defineProps<{
  open: boolean;
}>();

const emit = defineEmits<{
  'update:open': [value: boolean];
}>();

const router = useRouter();
const route = useRoute();
const serverStore = useServerStore();
const connectionStore = useConnectionStore();
const containerStore = useContainerStore();

const query = ref('');
const activeScope = ref<PaletteScope>('all');
const highlightedIndex = ref(0);
const recentIds = ref<string[]>([]);
const searchRef = ref<InstanceType<typeof Input> | null>(null);
const listboxRef = ref<HTMLElement | null>(null);

const scopes: Array<{ id: PaletteScope; label: string }> = [
  { id: 'all', label: 'All' },
  { id: 'containers', label: 'Containers' },
  { id: 'servers', label: 'Servers' },
  { id: 'pages', label: 'Pages' },
];

function stateToTone(state: ContainerState): StatusTone {
  if (state === 'running') return 'success';
  if (state === 'paused' || state === 'restarting') return 'warning';
  if (state === 'dead') return 'danger';
  return 'neutral';
}

function serverStateToTone(serverId: string): StatusTone {
  switch (connectionStore.getDisplayMeta(serverId).severity) {
    case 'success':
      return 'success';
    case 'warning':
      return 'warning';
    case 'danger':
      return 'danger';
    default:
      return 'neutral';
  }
}

async function refreshConnectedContainers() {
  const connected = serverStore.servers.filter((srv) => connectionStore.isConnected(srv.id));
  if (connected.length === 0) return;
  const client = getIpcClient();
  await Promise.all(
    connected.map(async (srv) => {
      try {
        const list = await client.containerList(srv.id);
        containerStore.setContainersForServer(srv.id, list);
      } catch {
        // Keep existing cached metadata on transient errors
      }
    }),
  );
}

watch(
  () => props.open,
  async (isOpen) => {
    if (isOpen) {
      query.value = '';
      activeScope.value = 'all';
      highlightedIndex.value = 0;
      void refreshConnectedContainers();
      await nextTick();
      const el = searchRef.value?.$el;
      if (el instanceof HTMLInputElement) {
        el.focus();
      }
    }
  },
);

watch([query, activeScope], () => {
  highlightedIndex.value = 0;
});

watch(
  () => route.fullPath,
  () => {
    if (props.open) {
      emit('update:open', false);
    }
  },
);

const parsedQuery = computed(() => {
  const raw = query.value.trim();
  let scopeOverride: PaletteScope | null = null;
  let clean = raw;
  if (raw.startsWith('#')) {
    scopeOverride = 'containers';
    clean = raw.slice(1).trim();
  } else if (raw.startsWith('@')) {
    scopeOverride = 'servers';
    clean = raw.slice(1).trim();
  } else if (raw.startsWith('>')) {
    scopeOverride = 'pages';
    clean = raw.slice(1).trim();
  }
  const tokens = clean
    .toLowerCase()
    .split(/\s+/)
    .filter((t) => t.length > 0);
  return {
    effectiveScope: scopeOverride ?? activeScope.value,
    tokens,
  };
});

const baseEntries = computed<CommandEntry[]>(() => {
  const nav: CommandEntry[] = APP_NAV_ITEMS.map((item) => ({
    id: `nav-${item.id}`,
    group: 'Pages',
    kind: 'nav',
    icon: item.icon,
    label: item.label,
    hint: item.to,
    keywords: item.keywords,
    run: () => void router.push(item.to),
  }));

  const srvs: CommandEntry[] = serverStore.servers.map((s) => ({
    id: `srv-${s.id}`,
    group: 'Servers',
    kind: 'server',
    icon: ServerIcon,
    label: `Switch to ${s.name}`,
    hint: `${s.transportMode.toUpperCase()} · ${s.host}`,
    keywords: `${s.name} ${s.host} ${s.transportMode} ${s.sshHostAlias ?? ''}`,
    tone: serverStateToTone(s.id),
    run: () => serverStore.selectServer(s.id),
  }));

  const serverById = new Map(serverStore.servers.map((s) => [s.id, s]));
  const ctrs: CommandEntry[] = [];
  for (const { serverId, container } of containerStore.allEntries) {
    const srv = serverById.get(serverId);
    if (!srv || !connectionStore.isConnected(serverId)) continue;
    const basePath = `/containers/${encodeURIComponent(serverId)}/${encodeURIComponent(container.id)}`;
    const selectAndPush = (path: string) => {
      serverStore.selectServer(serverId);
      void router.push(path);
    };
    const portTokens = container.ports
      .map((p) => (p.publicPort ? `${p.publicPort}:${p.privatePort}` : String(p.privatePort)))
      .join(' ');
    ctrs.push({
      id: `ctr-${serverId}-${container.id}`,
      group: 'Containers',
      kind: 'container',
      icon: Box,
      label: container.name,
      hint: container.composeProject ? `${srv.name} · ${container.composeProject}` : srv.name,
      keywords: `${container.image} ${container.id} ${container.state} ${container.composeProject ?? ''} ${container.composeService ?? ''} ${portTokens}`,
      tone: stateToTone(container.state),
      run: () => selectAndPush(basePath),
      openLogs: () => selectAndPush(`${basePath}?tab=logs`),
      openTerminal: () => selectAndPush(`${basePath}?tab=terminal`),
    });
  }

  return [...ctrs, ...srvs, ...nav];
});

const scopeCounts = computed(() => {
  const all = baseEntries.value.length;
  let containers = 0;
  let servers = 0;
  let pages = 0;
  for (const entry of baseEntries.value) {
    if (entry.kind === 'container') containers += 1;
    else if (entry.kind === 'server') servers += 1;
    else pages += 1;
  }
  return { all, containers, servers, pages };
});

const entries = computed<CommandEntry[]>(() => {
  const { effectiveScope, tokens } = parsedQuery.value;

  const scoped = baseEntries.value.filter((entry) => {
    if (effectiveScope === 'containers') return entry.kind === 'container';
    if (effectiveScope === 'servers') return entry.kind === 'server';
    if (effectiveScope === 'pages') return entry.kind === 'nav';
    return true;
  });

  if (tokens.length === 0) {
    if (effectiveScope !== 'all' || recentIds.value.length === 0) {
      return scoped;
    }
    const byId = new Map(scoped.map((e) => [e.id, e]));
    const recents = recentIds.value
      .map((id) => byId.get(id))
      .filter((e): e is CommandEntry => Boolean(e))
      .map((e) => ({ ...e, group: 'Recent' as const }));
    const recentSet = new Set(recents.map((e) => e.id));
    return [...recents, ...scoped.filter((e) => !recentSet.has(e.id))];
  }

  return scoped
    .map((entry) => {
      const labelLower = entry.label.toLowerCase();
      const hintLower = entry.hint.toLowerCase();
      const haystack = `${labelLower} ${hintLower} ${entry.keywords.toLowerCase()}`;
      if (!tokens.every((t) => haystack.includes(t))) return null;

      let score = 0;
      for (const token of tokens) {
        if (labelLower === token) score += 100;
        else if (labelLower.startsWith(token)) score += 60;
        else if (labelLower.includes(token)) score += 35;
        else if (hintLower.includes(token)) score += 15;
        else score += 5;
      }
      if (entry.kind === 'container') score += 8;
      return { entry, score };
    })
    .filter((item): item is { entry: CommandEntry; score: number } => item !== null)
    .sort((a, b) => b.score - a.score)
    .map((item) => item.entry);
});

const groupedEntries = computed(() => {
  const groups: Array<{ label: string; items: Array<{ entry: CommandEntry; index: number }> }> = [];
  entries.value.forEach((entry, index) => {
    let group = groups.find((item) => item.label === entry.group);
    if (!group) {
      group = { label: entry.group, items: [] };
      groups.push(group);
    }
    group.items.push({ entry, index });
  });
  return groups;
});

function highlightSegments(text: string): HighlightSegment[] {
  const tokens = parsedQuery.value.tokens;
  if (tokens.length === 0 || !text) return [{ text, match: false }];
  const lower = text.toLowerCase();
  const mask = new Array<boolean>(text.length).fill(false);
  for (const token of tokens) {
    let from = 0;
    while (from < lower.length) {
      const idx = lower.indexOf(token, from);
      if (idx === -1) break;
      for (let i = idx; i < idx + token.length; i += 1) {
        mask[i] = true;
      }
      from = idx + token.length;
    }
  }
  const segments: HighlightSegment[] = [];
  let current = mask[0] ?? false;
  let buffer = '';
  for (let i = 0; i < text.length; i += 1) {
    const flag = mask[i] ?? false;
    if (flag !== current && buffer.length > 0) {
      segments.push({ text: buffer, match: current });
      buffer = '';
      current = flag;
    }
    buffer += text[i]!;
  }
  if (buffer.length > 0) {
    segments.push({ text: buffer, match: current });
  }
  return segments;
}

watch(
  () => entries.value.length,
  (len) => {
    if (len === 0) {
      highlightedIndex.value = 0;
    } else if (highlightedIndex.value >= len) {
      highlightedIndex.value = len - 1;
    }
  },
);

watch(highlightedIndex, async () => {
  await nextTick();
  const activeOption = listboxRef.value?.querySelector<HTMLElement>('[aria-selected="true"]');
  if (activeOption && typeof activeOption.scrollIntoView === 'function') {
    activeOption.scrollIntoView({ block: 'nearest' });
  }
});

function recordRecent(entryId: string) {
  recentIds.value = [entryId, ...recentIds.value.filter((id) => id !== entryId)].slice(0, 4);
}

function execute(entry: CommandEntry, mode: 'default' | 'logs' | 'terminal' = 'default') {
  recordRecent(entry.id);
  if (mode === 'logs' && entry.openLogs) {
    entry.openLogs();
  } else if (mode === 'terminal' && entry.openTerminal) {
    entry.openTerminal();
  } else {
    entry.run();
  }
  emit('update:open', false);
}

function cycleScope(direction: 1 | -1) {
  const idx = scopes.findIndex((s) => s.id === activeScope.value);
  const next = (idx + direction + scopes.length) % scopes.length;
  activeScope.value = scopes[next]!.id;
}

function clearSearch() {
  query.value = '';
  const el = searchRef.value?.$el;
  if (el instanceof HTMLInputElement) {
    el.focus();
  }
}

function handleKeydown(event: KeyboardEvent) {
  if (event.key === 'Tab') {
    event.preventDefault();
    cycleScope(event.shiftKey ? -1 : 1);
    return;
  }

  const count = entries.value.length;
  if (count === 0) return;
  if (event.key === 'ArrowDown') {
    event.preventDefault();
    highlightedIndex.value = (highlightedIndex.value + 1) % count;
  } else if (event.key === 'ArrowUp') {
    event.preventDefault();
    highlightedIndex.value = (highlightedIndex.value - 1 + count) % count;
  } else if (event.key === 'Enter') {
    if (event.isComposing || event.keyCode === 229) return;
    const selected = entries.value[highlightedIndex.value];
    if (selected) {
      event.preventDefault();
      execute(selected);
    }
  }
}
</script>

<template>
  <Dialog
    :open="props.open"
    title="Command Palette"
    description="Search containers, Compose stacks, servers, and pages."
    headerless
    class="max-w-xl overflow-hidden p-0"
    @update:open="emit('update:open', $event)"
  >
    <div @keydown="handleKeydown">
      <div class="flex items-center gap-2.5 border-b border-border px-3.5">
        <Search class="h-4 w-4 shrink-0 text-fg-subtle" aria-hidden="true" />
        <Input
          ref="searchRef"
          v-model="query"
          placeholder="Search containers, servers, pages..."
          aria-label="Filter commands"
          class="h-11 flex-1 rounded-none border-0 bg-transparent px-0 text-body shadow-none focus:border-transparent focus-visible:outline-none"
        />
        <button
          v-if="query.length > 0"
          type="button"
          aria-label="Clear command search"
          class="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-badge text-fg-subtle transition-colors hover:bg-surface-muted hover:text-fg cursor-pointer"
          @click="clearSearch"
        >
          <X class="h-3.5 w-3.5" aria-hidden="true" />
        </button>
        <button
          type="button"
          aria-label="Close command palette"
          class="inline-flex shrink-0 cursor-pointer items-center rounded transition-opacity hover:opacity-80"
          @click="emit('update:open', false)"
        >
          <Kbd>Esc</Kbd>
        </button>
      </div>

      <div
        class="flex flex-wrap items-center gap-1 border-b border-border bg-surface-muted/40 px-3.5 py-1.5"
        role="group"
        aria-label="Search scope"
      >
        <button
          v-for="scope in scopes"
          :key="scope.id"
          type="button"
          :aria-pressed="parsedQuery.effectiveScope === scope.id"
          :class="[
            'inline-flex items-center gap-1.5 rounded-badge px-2 py-0.5 text-2xs font-medium transition-colors cursor-pointer',
            parsedQuery.effectiveScope === scope.id
              ? 'bg-accent text-accent-fg'
              : 'text-fg-muted hover:bg-surface hover:text-fg',
          ]"
          @click="activeScope = scope.id"
        >
          <span>{{ scope.label }}</span>
          <span
            :class="[
              'font-mono text-3xs tabular-nums',
              parsedQuery.effectiveScope === scope.id ? 'opacity-80' : 'text-fg-subtle',
            ]"
          >
            {{ scopeCounts[scope.id] }}
          </span>
        </button>
      </div>

      <div
        ref="listboxRef"
        class="max-h-96 overflow-y-auto dv-scroll p-2"
        role="listbox"
        aria-label="Commands"
      >
        <p v-if="entries.length === 0" class="py-10 text-center text-meta text-fg-muted">
          No matching results. Try another keyword or switch scope with Tab.
        </p>

        <div v-for="group in groupedEntries" :key="group.label" class="mb-1.5 last:mb-0">
          <p
            class="px-2 pb-1 pt-1.5 text-3xs font-semibold uppercase tracking-widest text-fg-subtle"
          >
            {{ group.label }}
          </p>

          <div
            v-for="{ entry, index } in group.items"
            :key="`${group.label}-${entry.id}`"
            role="option"
            :aria-selected="highlightedIndex === index"
            :class="[
              'flex w-full items-center justify-between gap-3 rounded-control px-2.5 py-1.5 text-left text-body transition-colors cursor-pointer',
              highlightedIndex === index
                ? 'bg-accent-soft text-fg'
                : 'text-fg-muted hover:bg-surface-muted hover:text-fg',
            ]"
            @mouseenter="highlightedIndex = index"
            @click="execute(entry)"
          >
            <span class="flex min-w-0 items-center gap-2.5 font-medium">
              <component
                :is="entry.icon"
                :class="[
                  'h-3.5 w-3.5 shrink-0',
                  highlightedIndex === index ? 'text-accent' : 'text-fg-subtle',
                ]"
                aria-hidden="true"
              />
              <StatusDot v-if="entry.tone" :tone="entry.tone" class="shrink-0" />

              <span class="truncate">
                <span
                  v-for="(seg, sIdx) in highlightSegments(entry.label)"
                  :key="sIdx"
                  :class="
                    seg.match
                      ? 'font-semibold text-fg underline decoration-accent/60 underline-offset-2'
                      : undefined
                  "
                >
                  {{ seg.text }}
                </span>
              </span>
            </span>

            <span class="flex shrink-0 items-center gap-2">
              <span class="hidden font-mono text-2xs text-fg-subtle sm:inline">
                <span
                  v-for="(seg, hIdx) in highlightSegments(entry.hint)"
                  :key="hIdx"
                  :class="seg.match ? 'font-semibold text-fg' : undefined"
                >
                  {{ seg.text }}
                </span>
              </span>

              <template v-if="entry.kind === 'container' && highlightedIndex === index">
                <button
                  type="button"
                  :aria-label="`Open logs for ${entry.label}`"
                  class="inline-flex items-center gap-1 rounded-badge border border-border bg-surface px-1.5 py-0.5 text-3xs font-medium text-fg-muted transition-colors hover:border-border-strong hover:text-fg cursor-pointer"
                  @click.stop="execute(entry, 'logs')"
                >
                  <ScrollText class="h-3 w-3" aria-hidden="true" />
                  Logs
                </button>
                <button
                  type="button"
                  :aria-label="`Open terminal for ${entry.label}`"
                  class="inline-flex items-center gap-1 rounded-badge border border-border bg-surface px-1.5 py-0.5 text-3xs font-medium text-fg-muted transition-colors hover:border-border-strong hover:text-fg cursor-pointer"
                  @click.stop="execute(entry, 'terminal')"
                >
                  <TerminalSquare class="h-3 w-3" aria-hidden="true" />
                  Shell
                </button>
              </template>

              <CornerDownLeft
                v-else-if="highlightedIndex === index"
                class="h-3.5 w-3.5 text-fg-subtle"
                aria-hidden="true"
              />
            </span>
          </div>
        </div>
      </div>

      <div
        class="flex flex-wrap items-center justify-between gap-2 border-t border-border bg-surface-muted/40 px-3.5 py-2 text-3xs text-fg-subtle"
      >
        <div class="flex flex-wrap items-center gap-3">
          <span class="inline-flex items-center gap-1"><Kbd>↑↓</Kbd> Navigate</span>
          <span class="inline-flex items-center gap-1"><Kbd>↵</Kbd> Open</span>
          <span class="inline-flex items-center gap-1"><Kbd>Tab</Kbd> Scope</span>
          <span class="inline-flex items-center gap-1"><Kbd>Esc</Kbd> Close</span>
        </div>
        <span class="font-mono tabular-nums">{{ entries.length }} results</span>
      </div>
    </div>
  </Dialog>
</template>
