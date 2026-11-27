<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, ref, watch } from 'vue';
import { FitAddon } from '@xterm/addon-fit';
import { Terminal } from '@xterm/xterm';
import '@xterm/xterm/css/xterm.css';
import { Plus, TerminalSquare, X } from 'lucide-vue-next';
import Badge from '@/components/ui/Badge.vue';
import Button from '@/components/ui/Button.vue';
import ErrorBanner from '@/components/ui/ErrorBanner.vue';
import Select, { type SelectOption } from '@/components/ui/Select.vue';
import StatusDot from '@/components/ui/StatusDot.vue';
import { useTerminal } from '@/composables/useTerminal';
import { getXtermThemePalette } from '@/lib/themeTokens';
import { usePreferencesStore } from '@/stores/preferences';

const props = defineProps<{
  serverId?: string | null;
  containerId?: string | null;
  containerName?: string;
  fillHeight?: boolean;
}>();

const preferencesStore = usePreferencesStore();
const terminalPalette = computed(() =>
  getXtermThemePalette(preferencesStore.resolvedTheme, preferencesStore.terminalTheme),
);
const {
  tabs,
  activeTabId,
  activeTab,
  registerOutputSink,
  unregisterOutputSink,
  openTab,
  sendInput,
  resizeTab,
  closeTab,
} = useTerminal();

const mountRefs = new Map<string, HTMLElement>();
const terminals = new Map<
  string,
  { term: Terminal; fit: FitAddon; observer: ResizeObserver | null }
>();
const tabCounter = ref(0);
const selectedShell = ref('/bin/sh');
const shellOptions: SelectOption[] = [
  { value: '/bin/sh', label: '/bin/sh' },
  { value: '/bin/bash', label: '/bin/bash' },
  { value: '/bin/ash', label: '/bin/ash' },
];
let isUnmounted = false;

function setHostRef(tabId: string, el: unknown) {
  if (el instanceof HTMLElement) {
    mountRefs.set(tabId, el);
  }
}

function initTerminalForTab(tabId: string) {
  if (terminals.has(tabId)) return;
  const hostEl = mountRefs.get(tabId);
  if (!hostEl) return;

  try {
    const term = new Terminal({
      cursorBlink: true,
      fontFamily: "'JetBrains Mono', ui-monospace, SFMono-Regular, monospace",
      fontSize: preferencesStore.terminalFontSize,
      theme: terminalPalette.value,
      scrollback: 1500,
    });
    const fit = new FitAddon();
    term.loadAddon(fit);
    term.open(hostEl);
    try {
      fit.fit();
    } catch {
      // Ignore layout errors in headless environments
    }

    term.onData((data) => {
      void sendInput(tabId, data);
    });

    registerOutputSink(tabId, (bytes) => {
      term.write(bytes);
    });

    let observer: ResizeObserver | null = null;
    if (typeof ResizeObserver !== 'undefined') {
      observer = new ResizeObserver(() => {
        try {
          fit.fit();
          void resizeTab(tabId, term.cols, term.rows);
        } catch {
          // Ignore resize errors during teardown
        }
      });
      observer.observe(hostEl);
    }

    terminals.set(tabId, { term, fit, observer });
  } catch {
    // Graceful fallback if DOM lacks canvas metrics
  }
}

function disposeTerminalForTab(tabId: string) {
  unregisterOutputSink(tabId);
  const entry = terminals.get(tabId);
  if (entry) {
    entry.observer?.disconnect();
    entry.term.dispose();
    terminals.delete(tabId);
  }
  mountRefs.delete(tabId);
}

async function createNewTab() {
  if (isUnmounted || !props.serverId || !props.containerId) return;
  tabCounter.value += 1;
  const label = `${props.containerName || props.containerId.slice(0, 8)} #${tabCounter.value}`;
  const tabId = await openTab(props.serverId, props.containerId, label, 80, 24, [
    selectedShell.value || '/bin/sh',
  ]);
  if (isUnmounted) return;
  await nextTick();
  if (isUnmounted) return;
  initTerminalForTab(tabId);
}

async function handleCloseTab(tabId: string) {
  disposeTerminalForTab(tabId);
  await closeTab(tabId);
}

watch(activeTabId, async (tabId) => {
  if (!tabId) return;
  await nextTick();
  const entry = terminals.get(tabId);
  if (!entry) return;
  try {
    entry.fit.fit();
    void resizeTab(tabId, entry.term.cols, entry.term.rows);
    entry.term.focus();
  } catch {
    // Ignore layout errors in headless environments
  }
});

watch(terminalPalette, (theme) => {
  for (const { term } of terminals.values()) {
    term.options.theme = theme;
  }
});

watch(
  () => preferencesStore.terminalFontSize,
  (fontSize) => {
    for (const { term, fit } of terminals.values()) {
      term.options.fontSize = fontSize;
      try {
        fit.fit();
      } catch {
        // Ignore
      }
    }
  },
);

watch([() => props.serverId, () => props.containerId], async ([srvId, ctrId]) => {
  for (const tabId of [...terminals.keys()]) {
    disposeTerminalForTab(tabId);
  }
  for (const tab of [...tabs.value]) {
    await closeTab(tab.tabId);
  }
  tabCounter.value = 0;
  if (srvId && ctrId) {
    await createNewTab();
  }
});

onMounted(async () => {
  if (props.serverId && props.containerId && tabs.value.length === 0) {
    await createNewTab();
  }
});

onUnmounted(() => {
  isUnmounted = true;
  for (const tabId of [...terminals.keys()]) {
    disposeTerminalForTab(tabId);
  }
});
</script>

<template>
  <div
    :class="[
      'flex flex-col overflow-hidden rounded-card border border-border bg-surface',
      props.fillHeight && 'min-h-0 flex-1',
    ]"
  >
    <div
      class="flex shrink-0 items-center justify-between gap-2 border-b border-border bg-surface px-3 py-2"
    >
      <div class="flex min-w-0 flex-1 items-center gap-1 overflow-x-auto dv-scroll">
        <div
          v-for="tab in tabs"
          :key="tab.tabId"
          class="flex items-center gap-1.5 rounded-control px-2.5 py-1 text-meta font-medium transition-colors"
          :class="
            activeTab?.tabId === tab.tabId
              ? 'bg-surface-muted text-fg'
              : 'text-fg-muted hover:bg-surface-muted/60 hover:text-fg'
          "
        >
          <button
            type="button"
            class="flex items-center gap-1.5 cursor-pointer"
            @click="activeTabId = tab.tabId"
          >
            <TerminalSquare class="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span class="truncate max-w-36 font-mono">{{ tab.title }}</span>
          </button>
          <button
            type="button"
            :aria-label="`Close terminal tab ${tab.title}`"
            class="rounded p-0.5 text-fg-subtle hover:bg-surface-muted hover:text-fg cursor-pointer"
            @click="handleCloseTab(tab.tabId)"
          >
            <X class="h-3 w-3" aria-hidden="true" />
          </button>
        </div>
      </div>

      <div class="flex items-center gap-2 shrink-0">
        <Badge v-if="activeTab?.status === 'exited'" variant="secondary" class="font-mono">
          Exited ({{ activeTab.exitCode ?? 0 }})
        </Badge>
        <StatusDot
          v-else-if="activeTab?.status === 'connecting'"
          tone="warning"
          :pulse="true"
          class="text-2xs text-fg-muted"
        >
          Connecting…
        </StatusDot>
        <StatusDot
          v-else-if="activeTab?.status === 'open'"
          tone="success"
          class="text-2xs text-fg-muted"
        >
          Connected
        </StatusDot>
        <StatusDot
          v-else-if="activeTab?.status === 'error'"
          tone="danger"
          class="text-2xs text-danger"
        >
          Error
        </StatusDot>
        <StatusDot
          v-else-if="activeTab?.status === 'closed'"
          tone="neutral"
          class="text-2xs text-fg-muted"
        >
          Closed
        </StatusDot>

        <Select
          v-model="selectedShell"
          :options="shellOptions"
          variant="toolbar"
          aria-label="Shell command"
          class="min-h-7 w-28 font-mono text-2xs"
        />

        <Button
          variant="outline"
          size="xs"
          :disabled="!props.serverId || !props.containerId"
          aria-label="New terminal tab"
          @click="createNewTab"
        >
          <Plus class="h-3.5 w-3.5" aria-hidden="true" />
          New Tab
        </Button>
      </div>
    </div>

    <ErrorBanner v-if="activeTab?.error" :error="activeTab.error" class="m-3" />

    <div
      v-if="!props.serverId || !props.containerId"
      class="px-4 py-16 text-center text-2xs text-fg-muted"
    >
      Select a running container to open an interactive shell.
    </div>

    <div v-else-if="tabs.length === 0" class="px-4 py-16 text-center text-2xs text-fg-muted">
      No active terminal sessions. Click New Tab to start a shell.
    </div>

    <div
      v-else
      :class="['dv-terminal relative w-full p-2', props.fillHeight ? 'min-h-0 flex-1' : 'h-115']"
      :style="{ backgroundColor: terminalPalette.background }"
    >
      <div
        v-for="tab in tabs"
        :key="tab.tabId"
        v-show="activeTab?.tabId === tab.tabId"
        :ref="(el) => setHostRef(tab.tabId, el)"
        :aria-label="`Terminal viewport ${tab.title}`"
        class="h-full w-full"
      />
    </div>
  </div>
</template>
