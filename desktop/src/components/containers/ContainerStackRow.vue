<script setup lang="ts">
import { computed } from 'vue';
import {
  ChevronDown,
  ChevronRight,
  Layers,
  MoreHorizontal,
  Play,
  RotateCw,
  Square,
  Trash2,
} from 'lucide-vue-next';
import Badge from '@/components/ui/Badge.vue';
import Button from '@/components/ui/Button.vue';
import Checkbox from '@/components/ui/Checkbox.vue';
import DropdownMenu from '@/components/ui/DropdownMenu.vue';
import DropdownMenuItem from '@/components/ui/DropdownMenuItem.vue';
import StatusDot, { type StatusTone } from '@/components/ui/StatusDot.vue';
import { CONTAINER_GRID_CLASS } from '@/lib/containerTable';
import { cn } from '@/lib/utils';
import type { Container } from '@/types/ipc';
import { formatBytes, formatCpuPercent } from '@/utils/formatters';

const props = defineProps<{
  project: string;
  containers: Container[];
  runningCount: number;
  totalCount: number;
  cpuPercent: number;
  memoryUsedBytes: number;
  publishedPortCount: number;
  expanded: boolean;
  selectionState: boolean | 'indeterminate';
  focused: boolean;
  busy?: boolean;
}>();

const emit = defineEmits<{
  toggleExpand: [project: string];
  toggleSelect: [checked: boolean];
  stackAction: [project: string, action: 'start' | 'stop' | 'restart' | 'remove'];
  rowKeydown: [event: KeyboardEvent];
}>();

const stackTone = computed<StatusTone>(() => {
  if (props.runningCount === 0) return 'neutral';
  if (props.runningCount === props.totalCount) return 'success';
  return 'warning';
});

const stackStateLabel = computed(() => {
  if (props.runningCount === 0) return 'stopped';
  if (props.runningCount === props.totalCount) return 'running';
  return `${props.runningCount}/${props.totalCount} running`;
});

const hasStartable = computed(() =>
  props.containers.some((c) => c.state !== 'running' && c.state !== 'paused'),
);
const hasStoppable = computed(() => props.containers.some((c) => c.state === 'running'));
const hasRestartable = computed(() =>
  props.containers.some((c) => c.state === 'running' || c.state === 'paused'),
);
</script>

<template>
  <div
    role="row"
    :aria-expanded="props.expanded"
    :aria-selected="props.selectionState === true"
    :tabindex="props.focused ? 0 : -1"
    :class="
      cn(
        'grid min-h-[var(--dv-stack-row-min-h,3.25rem)] items-center gap-2 border-b border-border/70 px-3 py-1.5 text-xs transition-colors',
        CONTAINER_GRID_CLASS,
        props.selectionState === true
          ? 'bg-accent-soft/45'
          : 'bg-surface-muted/45 hover:bg-surface-muted/80 focus-visible:bg-surface-muted/80',
      )
    "
    @keydown="emit('rowKeydown', $event)"
  >
    <div role="gridcell" class="flex items-center justify-center">
      <Checkbox
        :model-value="props.selectionState"
        :aria-label="`Select stack ${props.project}`"
        @update:model-value="emit('toggleSelect', $event)"
      />
    </div>

    <div role="gridcell" class="min-w-0">
      <button
        type="button"
        class="flex max-w-full items-center gap-2 text-left transition-colors hover:text-accent cursor-pointer"
        :aria-expanded="props.expanded"
        :aria-label="`${props.expanded ? 'Collapse' : 'Expand'} stack ${props.project}`"
        @click="emit('toggleExpand', props.project)"
      >
        <ChevronDown
          v-if="props.expanded"
          class="h-3.5 w-3.5 shrink-0 text-fg-subtle"
          aria-hidden="true"
        />
        <ChevronRight v-else class="h-3.5 w-3.5 shrink-0 text-fg-subtle" aria-hidden="true" />
        <Layers class="h-3.5 w-3.5 shrink-0 text-fg-muted" aria-hidden="true" />
        <span class="truncate text-body font-semibold text-fg">{{ props.project }}</span>
        <Badge variant="outline" class="shrink-0">Stack</Badge>
      </button>
    </div>

    <div role="gridcell" class="min-w-0">
      <span class="font-mono text-2xs text-fg-subtle">
        {{ props.totalCount }} {{ props.totalCount === 1 ? 'service' : 'services' }}
      </span>
    </div>

    <div role="gridcell" class="min-w-0">
      <StatusDot :tone="stackTone" class="text-2xs text-fg-muted">
        {{ stackStateLabel }}
      </StatusDot>
    </div>

    <div role="gridcell" class="hidden min-w-0 xl:block">
      <span class="font-mono text-2xs text-fg-subtle">
        {{ props.publishedPortCount > 0 ? `${props.publishedPortCount} published` : '—' }}
      </span>
    </div>

    <div role="gridcell" class="min-w-0">
      <span class="font-mono text-2xs font-medium text-fg tabular-nums">
        {{ formatCpuPercent(props.cpuPercent) }}
      </span>
    </div>

    <div role="gridcell" class="min-w-0">
      <span class="font-mono text-2xs font-medium text-fg tabular-nums">
        {{ formatBytes(props.memoryUsedBytes) }}
      </span>
    </div>

    <div role="gridcell" class="flex justify-end">
      <DropdownMenu>
        <template #trigger>
          <Button
            variant="ghost"
            size="icon-sm"
            :disabled="props.busy"
            :aria-label="`Actions for stack ${props.project}`"
            class="text-fg-subtle"
          >
            <RotateCw
              v-if="props.busy"
              class="h-3.5 w-3.5 animate-spin text-accent"
              aria-hidden="true"
            />
            <MoreHorizontal v-else class="h-4 w-4" aria-hidden="true" />
          </Button>
        </template>

        <DropdownMenuItem
          v-if="hasStartable"
          :disabled="props.busy"
          @select="emit('stackAction', props.project, 'start')"
        >
          <Play class="h-3.5 w-3.5 text-success" aria-hidden="true" />
          Start Stack
        </DropdownMenuItem>

        <DropdownMenuItem
          v-if="hasStoppable"
          :disabled="props.busy"
          @select="emit('stackAction', props.project, 'stop')"
        >
          <Square class="h-3.5 w-3.5 text-warning" aria-hidden="true" />
          Stop Stack
        </DropdownMenuItem>

        <DropdownMenuItem
          v-if="hasRestartable"
          :disabled="props.busy"
          @select="emit('stackAction', props.project, 'restart')"
        >
          <RotateCw class="h-3.5 w-3.5 text-fg-subtle" aria-hidden="true" />
          Restart Stack
        </DropdownMenuItem>

        <DropdownMenuItem
          destructive
          :disabled="props.busy"
          @select="emit('stackAction', props.project, 'remove')"
        >
          <Trash2 class="h-3.5 w-3.5" aria-hidden="true" />
          Remove Stack
        </DropdownMenuItem>
      </DropdownMenu>
    </div>
  </div>
</template>
