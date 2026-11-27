<script setup lang="ts">
import { onMounted, onUnmounted } from 'vue';
import { RouterView } from 'vue-router';
import { usePlatformShortcuts } from '@/composables/usePlatformShortcuts';
import { useServers } from '@/composables/useServers';
import AppLayout from '@/layouts/AppLayout.vue';
import { getIpcClient, subscribeConnectionStatus } from '@/services/tauri/client';
import { useConnectionStore } from '@/stores/connection';
import { usePreferencesStore } from '@/stores/preferences';
import { useServerStore } from '@/stores/server';

const preferencesStore = usePreferencesStore();
const connectionStore = useConnectionStore();
const serverStore = useServerStore();
const { loadServers } = useServers();
const { isCommandShortcut } = usePlatformShortcuts();
let unlistenConnectionStatus: (() => void) | null = null;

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
  await preferencesStore.initPreferences();
  await loadServers();
});

onUnmounted(() => {
  window.removeEventListener('keydown', handleAppearanceShortcut);
  if (unlistenConnectionStatus) {
    unlistenConnectionStatus();
    unlistenConnectionStatus = null;
  }
});
</script>

<template>
  <AppLayout>
    <RouterView />
  </AppLayout>
</template>
