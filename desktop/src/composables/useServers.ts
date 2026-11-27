import { ref } from 'vue';
import { getIpcClient, toAppError } from '@/services/tauri/client';
import { useConnectionStore } from '@/stores/connection';
import { useContainerStore } from '@/stores/container';
import { usePreferencesStore } from '@/stores/preferences';
import { useServerStore } from '@/stores/server';
import type { AppError, MtlsEnrollConfig, SshServerConfig } from '@/types/ipc';

export function useServers() {
  const serverStore = useServerStore();
  const connectionStore = useConnectionStore();
  const containerStore = useContainerStore();
  const preferencesStore = usePreferencesStore();
  const actionError = ref<AppError | null>(null);
  const discoveringSsh = ref(false);
  const submitting = ref(false);

  async function loadServers(options?: { restoreSelection?: boolean }) {
    serverStore.setLoading(true);
    actionError.value = null;
    try {
      const client = getIpcClient();
      const list = await client.serverList();
      serverStore.setServers(list);

      if (
        options?.restoreSelection &&
        preferencesStore.lastSelectedServerId &&
        list.some((s) => s.id === preferencesStore.lastSelectedServerId)
      ) {
        serverStore.selectServer(preferencesStore.lastSelectedServerId);
      }

      await Promise.all(
        list.map(async (srv) => {
          try {
            const health = await client.serverHealth(srv.id);
            connectionStore.setHealth(srv.id, health);
            if (health.agentReachable) {
              const info = await client.serverInfo(srv.id);
              serverStore.setServerInfo(srv.id, info);
            }
          } catch (err) {
            connectionStore.setError(srv.id, toAppError(err, srv.id));
          }
        }),
      );
    } catch (err) {
      actionError.value = toAppError(err);
    } finally {
      serverStore.setLoading(false);
    }
  }

  async function discoverSshHosts() {
    discoveringSsh.value = true;
    actionError.value = null;
    try {
      const hosts = await getIpcClient().sshHostsDiscover();
      serverStore.setSshHosts(hosts);
      return hosts;
    } catch (err) {
      actionError.value = toAppError(err);
      return [];
    } finally {
      discoveringSsh.value = false;
    }
  }

  async function addSshServer(config: SshServerConfig) {
    submitting.value = true;
    actionError.value = null;
    try {
      const client = getIpcClient();
      const server = await client.serverAddSsh(config);
      serverStore.upsertServer(server);
      serverStore.selectServer(server.id);
      const health = await client.serverHealth(server.id);
      connectionStore.setHealth(server.id, health);
      if (health.agentReachable) {
        const info = await client.serverInfo(server.id);
        serverStore.setServerInfo(server.id, info);
      }
      return server;
    } catch (err) {
      const appErr = toAppError(err);
      actionError.value = appErr;
      throw appErr;
    } finally {
      submitting.value = false;
    }
  }

  async function enrollMtlsServer(config: MtlsEnrollConfig) {
    submitting.value = true;
    actionError.value = null;
    try {
      const client = getIpcClient();
      const server = await client.serverEnroll(config);
      serverStore.upsertServer(server);
      serverStore.selectServer(server.id);
      const health = await client.serverHealth(server.id);
      connectionStore.setHealth(server.id, health);
      if (health.agentReachable) {
        const info = await client.serverInfo(server.id);
        serverStore.setServerInfo(server.id, info);
      }
      return server;
    } catch (err) {
      const appErr = toAppError(err);
      actionError.value = appErr;
      throw appErr;
    } finally {
      submitting.value = false;
    }
  }

  async function connectServer(serverId: string) {
    actionError.value = null;
    connectionStore.setStatus(serverId, 'CONNECTING');
    try {
      const client = getIpcClient();
      const status = await client.serverConnect(serverId);
      connectionStore.setStatus(serverId, status.state, status.error ?? null);
      if (
        status.state === 'CONNECTED' ||
        status.state === 'DEGRADED' ||
        status.state === 'DOCKER_UNAVAILABLE'
      ) {
        const nextConnected = [
          ...preferencesStore.lastConnectedServerIds.filter((id) => id !== serverId),
          serverId,
        ];
        void preferencesStore
          .updatePreferences({
            lastConnectedServerIds: nextConnected,
            lastSelectedServerId: serverId,
          })
          .catch(() => {});

        const health = await client.serverHealth(serverId);
        connectionStore.setHealth(serverId, health);
        if (health.agentReachable) {
          const info = await client.serverInfo(serverId);
          serverStore.setServerInfo(serverId, info);
        }
      }
    } catch (err) {
      const appErr = toAppError(err, serverId);
      connectionStore.setError(serverId, appErr);
      actionError.value = appErr;
    }
  }

  async function disconnectServer(serverId: string) {
    actionError.value = null;
    try {
      await getIpcClient().serverDisconnect(serverId);
      connectionStore.setStatus(serverId, 'DISCONNECTED', null);
      containerStore.clearServer(serverId);
      if (preferencesStore.lastConnectedServerIds.includes(serverId)) {
        const nextConnected = preferencesStore.lastConnectedServerIds.filter(
          (id) => id !== serverId,
        );
        void preferencesStore
          .updatePreferences({ lastConnectedServerIds: nextConnected })
          .catch(() => {});
      }
    } catch (err) {
      const appErr = toAppError(err, serverId);
      connectionStore.setError(serverId, appErr);
      actionError.value = appErr;
    }
  }

  async function removeServer(serverId: string) {
    actionError.value = null;
    try {
      await getIpcClient().serverRemove(serverId);
      serverStore.removeServer(serverId);
      connectionStore.clearServer(serverId);
      containerStore.clearServer(serverId);
      const nextConnected = preferencesStore.lastConnectedServerIds.filter((id) => id !== serverId);
      const patch: { lastConnectedServerIds?: string[]; lastSelectedServerId?: string | null } = {};
      if (nextConnected.length !== preferencesStore.lastConnectedServerIds.length) {
        patch.lastConnectedServerIds = nextConnected;
      }
      if (preferencesStore.lastSelectedServerId === serverId) {
        patch.lastSelectedServerId = serverStore.selectedServerId ?? null;
      }
      if (Object.keys(patch).length > 0) {
        void preferencesStore.updatePreferences(patch).catch(() => {});
      }
    } catch (err) {
      const appErr = toAppError(err, serverId);
      actionError.value = appErr;
      throw appErr;
    }
  }

  async function reconnectLastServers() {
    if (!preferencesStore.reconnectOnStartup) return;
    const validSet = new Set(serverStore.servers.map((s) => s.id));
    const saved = preferencesStore.lastConnectedServerIds;
    const targets = saved.filter((id) => validSet.has(id));
    if (targets.length !== saved.length) {
      void preferencesStore.updatePreferences({ lastConnectedServerIds: targets }).catch(() => {});
    }
    if (targets.length === 0) return;

    const toConnect = targets.filter((id) => {
      const state = connectionStore.getState(id);
      return state === 'DISCONNECTED';
    });
    if (toConnect.length === 0) return;

    await Promise.allSettled(toConnect.map((id) => connectServer(id)));
  }

  return {
    actionError,
    discoveringSsh,
    submitting,
    loadServers,
    reconnectLastServers,
    discoverSshHosts,
    addSshServer,
    enrollMtlsServer,
    connectServer,
    disconnectServer,
    removeServer,
  };
}
