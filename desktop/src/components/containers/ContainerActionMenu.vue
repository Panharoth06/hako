<script setup lang="ts">
import {
  Eye,
  MoreHorizontal,
  Pause,
  Play,
  RotateCw,
  ScrollText,
  Square,
  TerminalSquare,
  Trash2,
} from 'lucide-vue-next';
import Button from '@/components/ui/Button.vue';
import DropdownMenu from '@/components/ui/DropdownMenu.vue';
import DropdownMenuItem from '@/components/ui/DropdownMenuItem.vue';
import type { Container, ContainerActionType } from '@/types/ipc';

const props = defineProps<{
  container: Container;
  pendingAction?: ContainerActionType;
}>();

const emit = defineEmits<{
  action: [container: Container, action: ContainerActionType];
  inspect: [container: Container];
  openLogs: [container: Container];
  openTerminal: [container: Container];
}>();

const isRunning = () => props.container.state === 'running';
const isPaused = () => props.container.state === 'paused';
const isBusy = () => props.pendingAction !== undefined;
</script>

<template>
  <DropdownMenu>
    <template #trigger>
      <Button
        variant="ghost"
        size="icon-sm"
        :disabled="isBusy()"
        :aria-label="`Actions for ${props.container.name}`"
        class="text-fg-subtle"
      >
        <RotateCw v-if="isBusy()" class="h-3.5 w-3.5 animate-spin text-accent" aria-hidden="true" />
        <MoreHorizontal v-else class="h-4 w-4" aria-hidden="true" />
      </Button>
    </template>

    <DropdownMenuItem @select="emit('inspect', props.container)">
      <Eye class="h-3.5 w-3.5 text-fg-subtle" aria-hidden="true" />
      Inspect & Details
    </DropdownMenuItem>

    <DropdownMenuItem @select="emit('openLogs', props.container)">
      <ScrollText class="h-3.5 w-3.5 text-fg-subtle" aria-hidden="true" />
      Logs
    </DropdownMenuItem>

    <DropdownMenuItem @select="emit('openTerminal', props.container)">
      <TerminalSquare class="h-3.5 w-3.5 text-fg-subtle" aria-hidden="true" />
      Terminal
    </DropdownMenuItem>

    <DropdownMenuItem
      v-if="!isRunning() && !isPaused()"
      :disabled="isBusy()"
      @select="emit('action', props.container, 'start')"
    >
      <Play class="h-3.5 w-3.5 text-success" aria-hidden="true" />
      Start
    </DropdownMenuItem>

    <DropdownMenuItem
      v-if="isPaused()"
      :disabled="isBusy()"
      @select="emit('action', props.container, 'unpause')"
    >
      <Play class="h-3.5 w-3.5 text-success" aria-hidden="true" />
      Unpause
    </DropdownMenuItem>

    <DropdownMenuItem
      v-if="isRunning()"
      :disabled="isBusy()"
      @select="emit('action', props.container, 'stop')"
    >
      <Square class="h-3.5 w-3.5 text-warning" aria-hidden="true" />
      Stop
    </DropdownMenuItem>

    <DropdownMenuItem
      v-if="isRunning() || isPaused()"
      :disabled="isBusy()"
      @select="emit('action', props.container, 'restart')"
    >
      <RotateCw class="h-3.5 w-3.5 text-fg-subtle" aria-hidden="true" />
      Restart
    </DropdownMenuItem>

    <DropdownMenuItem
      v-if="isRunning()"
      :disabled="isBusy()"
      @select="emit('action', props.container, 'pause')"
    >
      <Pause class="h-3.5 w-3.5 text-fg-subtle" aria-hidden="true" />
      Pause
    </DropdownMenuItem>

    <DropdownMenuItem
      destructive
      :disabled="isBusy()"
      @select="emit('action', props.container, 'remove')"
    >
      <Trash2 class="h-3.5 w-3.5" aria-hidden="true" />
      Remove
    </DropdownMenuItem>
  </DropdownMenu>
</template>
