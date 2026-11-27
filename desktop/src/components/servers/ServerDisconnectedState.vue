<script setup lang="ts">
import { computed } from 'vue';
import { KeyRound, Loader2, Plug, Terminal } from 'lucide-vue-next';
import Badge from '@/components/ui/Badge.vue';
import Button from '@/components/ui/Button.vue';
import EmptyState from '@/components/ui/EmptyState.vue';
import { useServers } from '@/composables/useServers';
import { useConnectionStore } from '@/stores/connection';
import type { Server } from '@/types/ipc';

const props = defineProps<{
  server: Server;
}>();

const emit = defineEmits<{
  connected: [serverId: string];
}>();

const connectionStore = useConnectionStore();
const { connectServer } = useServers();

const meta = computed(() => connectionStore.getDisplayMeta(props.server.id));
const isConnecting = computed(
  () =>
    meta.value.state === 'CONNECTING' ||
    meta.value.state === 'AUTHENTICATING' ||
    meta.value.state === 'RECONNECTING',
);

const transportLabel = computed(() =>
  props.server.transportMode === 'ssh' ? 'SSH auto-bootstrap' : 'Direct mTLS',
);

async function handleConnect() {
  await connectServer(props.server.id);
  if (connectionStore.isConnected(props.server.id)) {
    emit('connected', props.server.id);
  }
}
</script>

<template>
  <div class="rounded-card border border-border bg-surface">
    <div class="sr-only" aria-live="polite" aria-atomic="true">
      {{
        isConnecting ? `Connecting to ${props.server.name}` : `${props.server.name} is disconnected`
      }}
    </div>

    <EmptyState
      :title="`${props.server.name} is disconnected`"
      :description="`Connect over ${transportLabel} (${props.server.host}:${props.server.port}) to inspect live Docker workloads.`"
      :icon="props.server.transportMode === 'ssh' ? Terminal : KeyRound"
    >
      <div class="flex flex-col items-center gap-3">
        <div class="flex items-center gap-2">
          <Badge variant="outline" class="font-mono uppercase">
            {{ props.server.transportMode }}
          </Badge>
          <span class="font-mono text-2xs text-fg-subtle">
            {{ props.server.host }}:{{ props.server.port }}
          </span>
        </div>

        <Button size="sm" :disabled="isConnecting" @click="handleConnect">
          <Loader2 v-if="isConnecting" class="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
          <Plug v-else class="h-3.5 w-3.5" aria-hidden="true" />
          {{
            isConnecting
              ? `Connecting to ${props.server.name}...`
              : `Connect to ${props.server.name}`
          }}
        </Button>
      </div>
    </EmptyState>
  </div>
</template>
