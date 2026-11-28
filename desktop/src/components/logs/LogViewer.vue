<script setup lang="ts">
import { computed, nextTick, onUnmounted, ref, shallowRef, watch } from 'vue';
import { useVirtualizer } from '@tanstack/vue-virtual';
import {
  AlertTriangle,
  ArrowDownToLine,
  Check,
  ChevronDown,
  Copy,
  Pause,
  Play,
  Trash2,
  WrapText,
} from 'lucide-vue-next';
import Badge from '@/components/ui/Badge.vue';
import Button from '@/components/ui/Button.vue';
import ErrorBanner from '@/components/ui/ErrorBanner.vue';
import SearchInput from '@/components/ui/SearchInput.vue';
import StatusDot, { type StatusTone } from '@/components/ui/StatusDot.vue';
import Tabs from '@/components/ui/Tabs.vue';
import TabsList from '@/components/ui/TabsList.vue';
import TabsTrigger from '@/components/ui/TabsTrigger.vue';
import { useLogs } from '@/composables/useLogs';
import { getXtermThemePalette } from '@/lib/themeTokens';
import { usePreferencesStore } from '@/stores/preferences';
import type { ContainerLogEntry } from '@/types/ipc';
import {
  isStyledAnsiSegment,
  parseAnsi,
  resolveAnsiSegmentStyle,
  stripAnsi,
  type AnsiSegment,
} from '@/utils/ansi';
import { formatTimeShort } from '@/utils/formatters';

const props = defineProps<{
  serverId?: string | null;
  containerId?: string | null;
  fillHeight?: boolean;
}>();

const preferencesStore = usePreferencesStore();
const {
  entries,
  filteredEntries,
  stderrCount,
  droppedCount,
  paused,
  followTail,
  lineWrap,
  streamFilter,
  searchQuery,
  error,
  activeSessionId,
  connecting,
  start,
  togglePause,
  clearLogs,
} = useLogs(() => preferencesStore.logTailCap);

const scrollParentRef = ref<HTMLElement | null>(null);
const activeStderrEntry = shallowRef<ContainerLogEntry | null>(null);
const copiedVisible = ref(false);
let copyResetTimer: ReturnType<typeof setTimeout> | null = null;

const ansiPalette = computed(() => getXtermThemePalette(preferencesStore.resolvedTheme, 'auto'));

function parseRowSegments(message: string): AnsiSegment[] {
  return parseAnsi(message);
}

function isPlainRow(segments: AnsiSegment[]): boolean {
  return segments.length === 0 || (segments.length === 1 && !isStyledAnsiSegment(segments[0]));
}

function segmentClass(seg: AnsiSegment): string[] {
  const classes: string[] = [];
  if (seg.bold) classes.push('font-semibold');
  if (seg.dim) classes.push('opacity-70');
  if (seg.italic) classes.push('italic');
  if (seg.underline && seg.strikethrough) {
    classes.push('underline line-through');
  } else if (seg.underline) {
    classes.push('underline');
  } else if (seg.strikethrough) {
    classes.push('line-through');
  }
  return classes;
}

function segmentStyle(seg: AnsiSegment): Record<string, string> {
  return resolveAnsiSegmentStyle(seg, ansiPalette.value);
}

const virtualizer = useVirtualizer(
  computed(() => ({
    count: filteredEntries.value.length,
    getScrollElement: () => scrollParentRef.value,
    estimateSize: () =>
      Math.round((lineWrap.value ? 36 : 24) * (preferencesStore.uiFontScale / 100)),
    overscan: 12,
    initialRect: { width: 900, height: 460 },
  })),
);

watch(
  () => preferencesStore.uiFontScale,
  () => {
    virtualizer.value.measure();
  },
);

const virtualRows = computed(() => virtualizer.value.getVirtualItems());
const totalSize = computed(() => virtualizer.value.getTotalSize());

const statusMeta = computed<{ label: string; tone: StatusTone; pulse: boolean }>(() => {
  if (error.value) {
    return { label: 'Error', tone: 'danger', pulse: false };
  }
  if (paused.value) {
    return { label: 'Paused', tone: 'warning', pulse: false };
  }
  if (connecting.value) {
    return { label: 'Connecting', tone: 'warning', pulse: true };
  }
  if (!activeSessionId.value) {
    return { label: 'Disconnected', tone: 'neutral', pulse: false };
  }
  if (followTail.value) {
    return { label: 'Live', tone: 'success', pulse: true };
  }
  return { label: 'Pinned', tone: 'neutral', pulse: false };
});

const visibleStderrIndices = computed(() => {
  const indices: number[] = [];
  filteredEntries.value.forEach((entry, idx) => {
    if (entry.stream === 'stderr') indices.push(idx);
  });
  return indices;
});

const activeStderrIndex = computed(() => {
  if (!activeStderrEntry.value) return -1;
  return filteredEntries.value.indexOf(activeStderrEntry.value);
});

const activeStderrOrdinal = computed(() => {
  const idx = activeStderrIndex.value;
  if (idx < 0) return 0;
  return visibleStderrIndices.value.indexOf(idx) + 1;
});

function measureRow(el: unknown) {
  if (el instanceof HTMLElement) {
    virtualizer.value.measureElement(el);
  }
}

function resetFilters() {
  activeStderrEntry.value = null;
  streamFilter.value = 'all';
  searchQuery.value = '';
}

function handleClearLogs() {
  activeStderrEntry.value = null;
  clearLogs();
}

function jumpToNextStderr() {
  const indices = visibleStderrIndices.value;
  if (indices.length === 0) return;
  followTail.value = false;
  const current = activeStderrIndex.value;
  const next = indices.find((idx) => idx > current) ?? indices[0]!;
  activeStderrEntry.value = filteredEntries.value[next] ?? null;
  virtualizer.value.scrollToIndex(next, { align: 'center' });
}

async function copyVisibleLogs() {
  if (filteredEntries.value.length === 0) return;
  const payload = filteredEntries.value
    .map((entry) => `${entry.timestamp} [${entry.stream}] ${stripAnsi(entry.message)}`)
    .join('\n');
  try {
    await navigator.clipboard?.writeText(payload);
    copiedVisible.value = true;
    if (copyResetTimer) clearTimeout(copyResetTimer);
    copyResetTimer = setTimeout(() => {
      copiedVisible.value = false;
    }, 1800);
  } catch {
    // Ignore clipboard access errors
  }
}

watch(lineWrap, async (wrapped) => {
  if (wrapped && scrollParentRef.value) {
    scrollParentRef.value.scrollLeft = 0;
  }
  await nextTick();
  virtualizer.value.measure();
});

watch(followTail, (following) => {
  if (following) {
    activeStderrEntry.value = null;
  }
});

watch(
  [() => props.serverId, () => props.containerId],
  ([srvId, ctrId]) => {
    activeStderrEntry.value = null;
    void start(srvId, ctrId);
  },
  { immediate: true },
);

watch(
  () => filteredEntries.value.length,
  async (len) => {
    if (followTail.value && len > 0) {
      await nextTick();
      virtualizer.value.scrollToIndex(len - 1, { align: 'end' });
    }
  },
);

onUnmounted(() => {
  if (copyResetTimer) {
    clearTimeout(copyResetTimer);
    copyResetTimer = null;
  }
});
</script>

<template>
  <div :class="['flex flex-col gap-3', props.fillHeight && 'min-h-0 flex-1']">
    <div class="flex shrink-0 flex-wrap items-center justify-between gap-2">
      <div class="flex flex-wrap items-center gap-2">
        <Tabs v-model="streamFilter">
          <TabsList aria-label="Filter log stream">
            <TabsTrigger value="all">All</TabsTrigger>
            <TabsTrigger value="stdout">stdout</TabsTrigger>
            <TabsTrigger value="stderr">
              <span>stderr</span>
              <span
                v-if="stderrCount > 0"
                class="rounded-badge bg-danger-soft px-1 font-mono text-3xs text-danger tabular-nums"
              >
                {{ stderrCount }}
              </span>
            </TabsTrigger>
          </TabsList>
        </Tabs>

        <SearchInput
          v-model="searchQuery"
          placeholder="Filter log lines..."
          aria-label="Filter log lines"
          :match-count="filteredEntries.length"
          :total-count="entries.length"
          input-class="h-8 text-meta"
          class="w-60"
        />
      </div>

      <div class="flex flex-wrap items-center gap-1.5">
        <Badge v-if="droppedCount > 0" variant="warning">
          <AlertTriangle class="h-3 w-3" aria-hidden="true" />
          {{ droppedCount }} dropped
        </Badge>

        <Button
          variant="ghost"
          size="xs"
          :disabled="visibleStderrIndices.length === 0"
          aria-label="Jump to next stderr"
          @click="jumpToNextStderr"
        >
          <ChevronDown class="h-3.5 w-3.5 text-danger" aria-hidden="true" />
          <span>Next stderr</span>
          <span
            v-if="activeStderrOrdinal > 0"
            class="rounded-badge bg-danger-soft px-1 font-mono text-3xs text-danger tabular-nums"
          >
            {{ activeStderrOrdinal }}/{{ visibleStderrIndices.length }}
          </span>
        </Button>

        <Button
          variant="ghost"
          size="xs"
          :disabled="filteredEntries.length === 0"
          aria-label="Copy visible logs"
          @click="copyVisibleLogs"
        >
          <Check v-if="copiedVisible" class="h-3.5 w-3.5 text-success" aria-hidden="true" />
          <Copy v-else class="h-3.5 w-3.5" aria-hidden="true" />
          {{ copiedVisible ? 'Copied' : 'Copy visible' }}
        </Button>

        <Button
          :variant="followTail ? 'secondary' : 'ghost'"
          size="xs"
          :aria-pressed="followTail"
          :class="followTail ? 'text-accent' : ''"
          @click="followTail = !followTail"
        >
          <ArrowDownToLine class="h-3.5 w-3.5" aria-hidden="true" />
          Follow
        </Button>

        <Button
          :variant="lineWrap ? 'secondary' : 'ghost'"
          size="xs"
          :aria-pressed="lineWrap"
          @click="lineWrap = !lineWrap"
        >
          <WrapText class="h-3.5 w-3.5" aria-hidden="true" />
          Wrap
        </Button>

        <Button variant="outline" size="xs" @click="togglePause">
          <Play v-if="paused" class="h-3.5 w-3.5" aria-hidden="true" />
          <Pause v-else class="h-3.5 w-3.5" aria-hidden="true" />
          {{ paused ? 'Resume' : 'Pause' }}
        </Button>

        <Button variant="ghost" size="xs" aria-label="Clear logs" @click="handleClearLogs">
          <Trash2 class="h-3.5 w-3.5" aria-hidden="true" />
          Clear
        </Button>
      </div>
    </div>

    <ErrorBanner
      v-if="error"
      class="shrink-0"
      :error="error"
      @retry="start(props.serverId, props.containerId)"
    />

    <div
      :class="[
        'flex flex-col overflow-hidden rounded-card border border-border bg-console',
        props.fillHeight && 'min-h-0 flex-1',
      ]"
    >
      <div
        class="flex shrink-0 items-center justify-between gap-3 border-b border-border/70 bg-console-muted px-3 py-1.5"
      >
        <StatusDot
          :tone="statusMeta.tone"
          :pulse="statusMeta.pulse"
          class="text-2xs text-console-subtle"
        >
          {{ statusMeta.label }}
        </StatusDot>
        <span class="font-mono text-3xs text-console-subtle tabular-nums">
          {{ filteredEntries.length }} lines
        </span>
      </div>

      <div
        v-if="!props.serverId || !props.containerId"
        class="px-4 py-14 text-center text-2xs text-console-subtle"
      >
        Select a container to stream logs.
      </div>

      <div
        v-else-if="connecting && entries.length === 0"
        class="px-4 py-14 text-center text-2xs text-console-subtle"
      >
        Connecting stream…
      </div>

      <div
        v-else-if="error && entries.length === 0"
        class="px-4 py-14 text-center text-2xs text-console-subtle"
      >
        Unable to load container logs.
      </div>

      <div
        v-else-if="entries.length === 0"
        class="px-4 py-14 text-center text-2xs text-console-subtle"
      >
        No logs emitted yet.
      </div>

      <div
        v-else-if="filteredEntries.length === 0"
        class="flex flex-col items-center gap-2.5 px-4 py-14 text-center text-2xs text-console-subtle"
      >
        <span>No log lines match the current filter.</span>
        <Button variant="outline" size="xs" @click="resetFilters">Clear filters</Button>
      </div>

      <div
        v-else
        ref="scrollParentRef"
        role="log"
        aria-live="off"
        aria-label="Container logs"
        :class="[
          props.fillHeight ? 'min-h-0 flex-1' : 'h-115',
          lineWrap ? 'overflow-x-hidden overflow-y-auto' : 'overflow-auto',
          'dv-scroll p-2 font-mono text-xs',
        ]"
      >
        <div :style="{ height: `${totalSize}px`, position: 'relative', minWidth: '100%' }">
          <div
            v-for="vRow in virtualRows"
            :key="vRow.index"
            :ref="measureRow"
            :data-index="vRow.index"
            :data-stderr-active="vRow.index === activeStderrIndex ? 'true' : undefined"
            :aria-current="vRow.index === activeStderrIndex ? 'true' : undefined"
            :style="{
              position: 'absolute',
              top: 0,
              left: 0,
              minWidth: '100%',
              width: lineWrap ? '100%' : 'max-content',
              transform: `translateY(${vRow.start}px)`,
            }"
            :class="[
              'flex items-start gap-2.5 border-l-2 px-2 py-0.5 leading-5 transition-colors',
              vRow.index === activeStderrIndex
                ? 'border-l-danger bg-danger-soft/55 hover:bg-danger-soft/70'
                : 'border-l-transparent hover:bg-surface-muted/50',
            ]"
          >
            <span class="shrink-0 text-2xs text-console-subtle">
              {{ formatTimeShort(filteredEntries[vRow.index]!.timestamp) }}
            </span>
            <span
              class="shrink-0 rounded px-1 text-3xs uppercase"
              :class="
                filteredEntries[vRow.index]!.stream === 'stderr'
                  ? 'bg-danger-soft text-danger'
                  : 'bg-surface-muted text-fg-subtle'
              "
            >
              {{ filteredEntries[vRow.index]!.stream }}
            </span>
            <span
              class="text-console-fg"
              :class="lineWrap ? 'min-w-0 flex-1 whitespace-pre-wrap break-all' : 'whitespace-pre'"
            >
              <template
                v-for="(segments, segGroupIdx) in [
                  parseRowSegments(filteredEntries[vRow.index]!.message),
                ]"
                :key="segGroupIdx"
              >
                <template v-if="isPlainRow(segments)">
                  {{ segments[0]?.text ?? '' }}
                </template>
                <template v-else>
                  <span
                    v-for="(seg, sIdx) in segments"
                    :key="sIdx"
                    :class="segmentClass(seg)"
                    :style="segmentStyle(seg)"
                    >{{ seg.text }}</span
                  >
                </template>
              </template>
            </span>
          </div>
        </div>
      </div>
    </div>
  </div>
</template>
