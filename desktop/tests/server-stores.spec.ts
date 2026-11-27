import { createPinia, setActivePinia } from 'pinia';
import { beforeEach, describe, expect, it } from 'vitest';
import { createMockIpcAdapter } from '@/services/tauri/mockAdapter';
import { setIpcClient } from '@/services/tauri/client';
import { mapErrorCodeToConnectionState, useConnectionStore } from '@/stores/connection';
import { usePreferencesStore } from '@/stores/preferences';
import { useServerStore } from '@/stores/server';

describe('Pinia Stores (server, connection, preferences)', () => {
  beforeEach(() => {
    setActivePinia(createPinia());
  });

  it('distinguishes AGENT_UNAVAILABLE from DOCKER_UNAVAILABLE and maps error states', () => {
    const conn = useConnectionStore();

    conn.setError('srv-1', {
      code: 'AGENT_UNAVAILABLE',
      message: 'SSH tunnel closed',
      serverId: 'srv-1',
      retryable: true,
    });
    expect(conn.getState('srv-1')).toBe('AGENT_UNAVAILABLE');
    expect(conn.getDisplayMeta('srv-1').agentReachable).toBe(false);
    expect(conn.getDisplayMeta('srv-1').dockerReachable).toBe(false);
    expect(conn.getError('srv-1')?.retryable).toBe(true);

    conn.setError('srv-2', {
      code: 'DOCKER_UNAVAILABLE',
      message: 'Socket permission denied',
      serverId: 'srv-2',
      retryable: true,
    });
    expect(conn.getState('srv-2')).toBe('DOCKER_UNAVAILABLE');
    expect(conn.getDisplayMeta('srv-2').agentReachable).toBe(true);
    expect(conn.getDisplayMeta('srv-2').dockerReachable).toBe(false);

    expect(
      mapErrorCodeToConnectionState({
        code: 'CERTIFICATE_INVALID',
        message: 'Bad pin',
        retryable: false,
      }),
    ).toBe('CERTIFICATE_INVALID');

    // setHealth preserves existing error for non-connected states when health.error is omitted
    conn.setHealth('srv-2', {
      serverId: 'srv-2',
      state: 'DOCKER_UNAVAILABLE',
      agentReachable: true,
      dockerReachable: false,
      checkedAt: '2026-11-26T00:00:00Z',
    });
    expect(conn.getError('srv-2')?.code).toBe('DOCKER_UNAVAILABLE');
  });

  it('manages server CRUD and selection cleanly', () => {
    const store = useServerStore();
    store.upsertServer({
      id: 'srv-a',
      name: 'alpha',
      transportMode: 'ssh',
      host: '10.0.0.1',
      port: 22,
      sshUser: 'deploy',
      enabled: true,
      createdAt: '2026-01-01T00:00:00Z',
      updatedAt: '2026-01-01T00:00:00Z',
    });
    expect(store.selectedServer?.id).toBe('srv-a');

    store.removeServer('srv-a');
    expect(store.servers).toHaveLength(0);
    expect(store.selectedServer).toBeNull();
  });

  it('syncs theme preference with DOM .dark class and localStorage', async () => {
    setIpcClient(createMockIpcAdapter());
    const prefs = usePreferencesStore();
    await prefs.initPreferences();

    await prefs.setTheme('dark');
    expect(document.documentElement.classList.contains('dark')).toBe(true);
    expect(document.documentElement.style.colorScheme).toBe('dark');
    expect(localStorage.getItem('dockview:theme')).toBe('dark');

    await prefs.setTheme('light');
    expect(document.documentElement.classList.contains('dark')).toBe(false);
    expect(document.documentElement.style.colorScheme).toBe('light');
    expect(localStorage.getItem('dockview:theme')).toBe('light');
  });
});
