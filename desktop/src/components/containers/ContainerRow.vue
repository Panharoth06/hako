<script setup lang="ts">
import { computed, ref } from 'vue';
import { Loader2 } from 'lucide-vue-next';
import {
  PopoverContent,
  PopoverPortal,
  PopoverRoot,
  PopoverTrigger,
  TooltipContent,
  TooltipPortal,
  TooltipProvider,
  TooltipRoot,
  TooltipTrigger,
} from 'reka-ui';
import ContainerActionMenu from '@/components/containers/ContainerActionMenu.vue';
import Badge from '@/components/ui/Badge.vue';
import Checkbox from '@/components/ui/Checkbox.vue';
import InfoDisclosure from '@/components/ui/InfoDisclosure.vue';
import StatusDot, { type StatusTone } from '@/components/ui/StatusDot.vue';
import { CONTAINER_GRID_CLASS } from '@/lib/containerTable';
import { cn } from '@/lib/utils';
import type { Container, ContainerActionType, ContainerPort } from '@/types/ipc';
import { formatBytes, formatCpuPercent, formatShortId } from '@/utils/formatters';

const props = defineProps<{
  container: Container;
  selected: boolean;
  focused: boolean;
  indented?: boolean;
  pendingAction?: ContainerActionType;
}>();

const emit = defineEmits<{
  toggleSelect: [checked: boolean];
  openDetail: [container: Container];
  openLogs: [container: Container];
  openTerminal: [container: Container];
  action: [container: Container, action: ContainerActionType];
  rowKeydown: [event: KeyboardEvent];
}>();

const stateTone = computed<StatusTone>(() => {
  switch (props.container.state) {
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

const stateTextClass = computed(() => {
  if (props.container.state === 'running') return 'text-fg-muted';
  if (props.container.state === 'paused' || props.container.state === 'restarting') {
    return 'text-warning';
  }
  if (props.container.state === 'dead') return 'text-danger';
  return 'text-fg-muted';
});

interface StatusDiagnostic {
  label: string;
  variant: 'success' | 'warning' | 'danger' | 'outline';
  isOom137: boolean;
}

const statusDiagnostic = computed<StatusDiagnostic | null>(() => {
  const raw = props.container.status || '';
  if (/\(unhealthy\)/i.test(raw)) {
    return { label: 'unhealthy', variant: 'danger', isOom137: false };
  }
  if (/\(health:\s*starting\)/i.test(raw)) {
    return { label: 'health: starting', variant: 'warning', isOom137: false };
  }
  if (/\(healthy\)/i.test(raw)) {
    return { label: 'healthy', variant: 'success', isOom137: false };
  }
  const exitMatch = raw.match(/Exited\s*\((\d+)\)/i);
  if (exitMatch) {
    const code = Number(exitMatch[1]);
    if (code === 137) {
      return { label: 'Exited (137)', variant: 'danger', isOom137: true };
    }
    if (code !== 0) {
      return { label: `Exited (${code})`, variant: 'warning', isOom137: false };
    }
    return null;
  }
  return null;
});

const displayImage = computed(() => {
  const digestIdx = props.container.image.indexOf('@sha256:');
  return digestIdx > 0 ? props.container.image.slice(0, digestIdx) : props.container.image;
});

const showComposeServiceSubtitle = computed(() => {
  const svc = props.container.composeService?.trim();
  return Boolean(props.indented && svc && svc !== props.container.name);
});

function formatPortBinding(p: ContainerPort): string {
  if (!p.publicPort) {
    return `${p.privatePort}/${p.protocol}`;
  }
  let scope = '*';
  if (p.ip === '127.0.0.1' || p.ip === '::1') {
    scope = 'local';
  } else if (p.ip && p.ip !== '0.0.0.0' && p.ip !== '::') {
    scope = p.ip;
  }
  return p.publicPort === p.privatePort
    ? `${scope}:${p.publicPort}`
    : `${scope}:${p.publicPort}->${p.privatePort}`;
}

const formattedPorts = computed(() => props.container.ports.map(formatPortBinding));
const visiblePort = computed(() => formattedPorts.value[0] ?? '—');
const overflowPortsCount = computed(() => Math.max(0, formattedPorts.value.length - 1));
const allPortsTooltip = computed(() => formattedPorts.value.join(', '));

const portsPopoverOpen = ref(false);
const portsTooltipOpen = ref(false);

function handlePortsTooltipOpenChange(next: boolean) {
  portsTooltipOpen.value = portsPopoverOpen.value ? false : next;
}

function handlePortsPopoverOpenChange(next: boolean) {
  portsPopoverOpen.value = next;
  if (next) {
    portsTooltipOpen.value = false;
  }
}

function handlePortsButtonKeydown(event: KeyboardEvent) {
  if (event.key === 'Escape' && portsPopoverOpen.value) {
    event.stopPropagation();
    portsPopoverOpen.value = false;
  }
}

const cpuBarPercent = computed(() => Math.max(0, Math.min(100, props.container.cpuPercent)));
const hasMemoryLimit = computed(() => props.container.memoryLimitBytes > 0);
const memoryPercent = computed(() => {
  if (!hasMemoryLimit.value) return 0;
  return Math.max(
    0,
    Math.min(100, (props.container.memoryUsedBytes / props.container.memoryLimitBytes) * 100),
  );
});

function memoryUtilizationTone(percent: number): string {
  if (percent >= 90) return 'bg-danger';
  if (percent >= 75) return 'bg-warning';
  return 'bg-chart-memory';
}
</script>

<template>
  <div
    role="row"
    :tabindex="props.focused ? 0 : -1"
    :aria-selected="props.selected"
    :class="
      cn(
        'grid min-h-[var(--dv-row-min-h,3.5rem)] items-center gap-2 border-b border-border/70 px-3 py-1.5 text-xs transition-colors last:border-b-0',
        CONTAINER_GRID_CLASS,
        props.selected
          ? 'bg-accent-soft/40'
          : 'bg-surface hover:bg-surface-muted/60 focus-visible:bg-surface-muted/70',
      )
    "
    @keydown="emit('rowKeydown', $event)"
  >
    <div role="gridcell" class="flex items-center justify-center">
      <Checkbox
        :model-value="props.selected"
        :aria-label="`Select ${props.container.name}`"
        @update:model-value="emit('toggleSelect', $event)"
      />
    </div>

    <div role="gridcell" :class="cn('min-w-0', props.indented && 'pl-6')">
      <div class="flex min-w-0 items-center gap-1.5">
        <Loader2
          v-if="props.pendingAction"
          class="h-3 w-3 shrink-0 animate-spin text-accent"
          aria-hidden="true"
        />
        <button
          type="button"
          class="block max-w-full truncate text-left text-body font-medium text-fg transition-colors hover:text-accent cursor-pointer"
          @click="emit('openDetail', props.container)"
        >
          {{ props.container.name }}
        </button>
      </div>
      <span class="mt-0.5 block truncate font-mono text-3xs text-fg-subtle">
        <template v-if="showComposeServiceSubtitle">
          {{ props.container.composeService }} · {{ formatShortId(props.container.id) }}
        </template>
        <template v-else>{{ formatShortId(props.container.id) }}</template>
      </span>
    </div>

    <div role="gridcell" class="min-w-0">
      <span
        class="block truncate font-mono text-2xs text-fg-muted"
        :title="props.container.image"
        >{{ displayImage }}</span
      >
    </div>

    <div role="gridcell" class="min-w-0">
      <StatusDot
        :tone="stateTone"
        :pulse="props.pendingAction === 'restart'"
        :class="['text-2xs', stateTextClass]"
      >
        {{ props.pendingAction ? `${props.pendingAction}...` : props.container.state }}
      </StatusDot>

      <div v-if="statusDiagnostic" class="mt-0.5 flex items-center gap-1">
        <Badge :variant="statusDiagnostic.variant" class="px-1 py-0 text-3xs leading-3.5">
          {{ statusDiagnostic.label }}
        </Badge>
        <InfoDisclosure
          v-if="statusDiagnostic.isOom137"
          label="About exit code 137"
          short-text="Exited (137) means SIGKILL, typically triggered by the Linux OOM killer."
          long-text="The container exceeded its memory limit or the VM ran out of RAM. Inspect container memory usage and host dmesg logs, or raise the memory limit."
          class="h-4 w-4 text-3xs"
        />
      </div>
    </div>

    <div role="gridcell" class="hidden min-w-0 xl:block">
      <PopoverRoot
        v-if="overflowPortsCount > 0"
        :open="portsPopoverOpen"
        @update:open="handlePortsPopoverOpenChange"
      >
        <TooltipProvider :delay-duration="120">
          <TooltipRoot :open="portsTooltipOpen" @update:open="handlePortsTooltipOpenChange">
            <TooltipTrigger as-child>
              <PopoverTrigger as-child>
                <button
                  type="button"
                  :aria-label="`All port bindings: ${allPortsTooltip}`"
                  :aria-expanded="portsPopoverOpen"
                  class="group inline-flex max-w-full items-center gap-1 rounded-control px-1 py-0.5 -mx-1 text-left transition-colors hover:bg-surface-muted focus-visible:bg-surface-muted cursor-pointer"
                  @keydown="handlePortsButtonKeydown"
                >
                  <span class="truncate font-mono text-2xs text-fg-muted group-hover:text-fg">
                    {{ visiblePort }}
                  </span>
                  <span
                    class="shrink-0 rounded-badge border border-border bg-surface-muted px-1 font-mono text-3xs text-fg-muted group-hover:border-border-strong group-hover:text-fg"
                  >
                    +{{ overflowPortsCount }}
                  </span>
                </button>
              </PopoverTrigger>
            </TooltipTrigger>
            <TooltipPortal>
              <TooltipContent
                side="top"
                :side-offset="6"
                class="z-50 max-w-xs rounded-control border border-border-strong bg-surface-elevated px-2.5 py-1.5 font-mono text-2xs text-fg shadow-menu"
              >
                <ul class="space-y-0.5">
                  <li v-for="(port, idx) in formattedPorts" :key="`${port}-${idx}`">
                    {{ port }}
                  </li>
                </ul>
              </TooltipContent>
            </TooltipPortal>
          </TooltipRoot>
        </TooltipProvider>

        <PopoverPortal>
          <PopoverContent
            side="bottom"
            align="start"
            :side-offset="6"
            class="z-50 w-56 rounded-panel border border-border-strong bg-surface-elevated p-2.5 text-meta text-fg shadow-menu focus:outline-none"
          >
            <p class="mb-1.5 text-3xs font-semibold uppercase tracking-widest text-fg-subtle">
              Port bindings ({{ formattedPorts.length }})
            </p>
            <ul class="max-h-48 space-y-1 overflow-y-auto dv-scroll font-mono text-2xs text-fg">
              <li
                v-for="(port, idx) in formattedPorts"
                :key="`${port}-pop-${idx}`"
                class="rounded-badge bg-surface-muted px-2 py-0.5 select-all"
              >
                {{ port }}
              </li>
            </ul>
          </PopoverContent>
        </PopoverPortal>
      </PopoverRoot>

      <div v-else class="flex items-center gap-1">
        <span class="truncate font-mono text-2xs text-fg-muted">
          {{ visiblePort }}
        </span>
      </div>
    </div>

    <div role="gridcell" class="min-w-0">
      <span class="block font-mono text-2xs text-fg tabular-nums">
        {{ formatCpuPercent(props.container.cpuPercent) }}
      </span>
      <div class="mt-1 h-0.5 w-full overflow-hidden rounded-full bg-surface-muted">
        <div class="h-full rounded-full bg-chart-cpu" :style="{ width: `${cpuBarPercent}%` }" />
      </div>
    </div>

    <div role="gridcell" class="min-w-0">
      <div class="flex items-baseline justify-between gap-1.5">
        <span class="font-mono text-2xs text-fg tabular-nums">
          {{ formatBytes(props.container.memoryUsedBytes) }}
        </span>
        <span v-if="!hasMemoryLimit" class="font-mono text-3xs text-fg-subtle">no limit</span>
      </div>
      <div
        v-if="hasMemoryLimit"
        class="mt-1 h-0.5 w-full overflow-hidden rounded-full bg-surface-muted"
      >
        <div
          :class="['h-full rounded-full', memoryUtilizationTone(memoryPercent)]"
          :style="{ width: `${memoryPercent}%` }"
        />
      </div>
    </div>

    <div role="gridcell" class="flex justify-end">
      <ContainerActionMenu
        :container="props.container"
        :pending-action="props.pendingAction"
        @action="(ctr, act) => emit('action', ctr, act)"
        @inspect="emit('openDetail', $event)"
        @open-logs="emit('openLogs', $event)"
        @open-terminal="emit('openTerminal', $event)"
      />
    </div>
  </div>
</template>
