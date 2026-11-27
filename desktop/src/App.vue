<script setup lang="ts">
import { onMounted, onUnmounted, watch } from 'vue';
import { RouterView } from 'vue-router';
import { useContainerStatsMonitor } from '@/composables/useContainerStatsMonitor';
import { usePlatformShortcuts } from '@/composables/usePlatformShortcuts';
import { useServers } from '@/composables/useServers';
import AppLayout from '@/layouts/AppLayout.vue';
import {
  getIpcClient,
  subscribeConnectionStatus,
  subscribeHealthStatus,
} from '@/services/tauri/client';
import { useConnectionStore } from '@/stores/connection';
import { usePreferencesStore } from '@/stores/preferences';
import { useServerStore } from '@/stores/server';

const preferencesStore = usePreferencesStore();
const connectionStore = useConnectionStore();
const serverStore = useServerStore();
const { loadServers, reconnectLastServers } = useServers();
const { isCommandShortcut } = usePlatformShortcuts();
useContainerStatsMonitor();
let unlistenConnectionStatus: (() => void) | null = null;
let unlistenHealthStatus: (() => void) | null = null;
let readyForSelectionSync = false;

function handleAppearanceShortcut(event: KeyboardEvent) {
  if (event.altKey) return;
  if (isCommandShortcut(event, '=') || isCommandShortcut(event, '+')) {
    event.preventDefault();
    void preferencesStore.stepUiFontScale(1);
    return;
  }
  if (isCommandShortcut(event, '-') || isCommandShortcut(event, '_')) {
    event.preventDefault();
    void preferencesStore.stepUiFontScale(-1);
    return;
  }
  if (isCommandShortcut(event, '0')) {
    event.preventDefault();
    void preferencesStore.resetUiFontScale();
  }
}

onMounted(async () => {
  window.addEventListener('keydown', handleAppearanceShortcut);
  unlistenConnectionStatus = await subscribeConnectionStatus((status) => {
    connectionStore.setStatus(status.serverId, status.state, status.error ?? null);
    if (status.state === 'CONNECTED' && !serverStore.metadataByServer[status.serverId]) {
      void getIpcClient()
        .serverInfo(status.serverId)
        .then((info) => serverStore.setServerInfo(status.serverId, info))
        .catch(() => {});
    }
  });
  unlistenHealthStatus = await subscribeHealthStatus((health) => {
    connectionStore.setHealth(health.serverId, health);
  });
  await preferencesStore.initPreferences();
  await loadServers({ restoreSelection: true });
  readyForSelectionSync = true;
  void reconnectLastServers();
});

watch(
  () => serverStore.selectedServerId,
  (nextId) => {
    if (!readyForSelectionSync || !preferencesStore.initialized) return;
    if ((nextId ?? null) === (preferencesStore.lastSelectedServerId ?? null)) return;
    void preferencesStore
      .updatePreferences({ lastSelectedServerId: nextId ?? null })
      .catch(() => {});
  },
);

onUnmounted(() => {
  window.removeEventListener('keydown', handleAppearanceShortcut);
  if (unlistenConnectionStatus) {
    unlistenConnectionStatus();
    unlistenConnectionStatus = null;
  }
  if (unlistenHealthStatus) {
    unlistenHealthStatus();
    unlistenHealthStatus = null;
  }
});
</script>

<template>
  <AppLayout>
    <RouterView v-slot="{ Component }">
      <KeepAlive :include="['OverviewView', 'MonitoringView']">
        <component :is="Component" />
      </KeepAlive>
    </RouterView>
  </AppLayout>
</template>
