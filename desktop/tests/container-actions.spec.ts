import { createPinia, setActivePinia } from 'pinia';
import { flushPromises, mount } from '@vue/test-utils';
import { describe, expect, it, vi } from 'vitest';
import ContainerActionMenu from '@/components/containers/ContainerActionMenu.vue';
import RemoveContainerDialog from '@/components/containers/RemoveContainerDialog.vue';
import { useContainers } from '@/composables/useContainers';
import { IpcClientError, setIpcClient } from '@/services/tauri/client';
import { createMockIpcAdapter } from '@/services/tauri/mockAdapter';

describe('Optimistic Container Actions & Rollback', () => {
  it('optimistically updates state and rolls back cleanly with AppError and announcement on IPC failure', async () => {
    setActivePinia(createPinia());
    const mock = createMockIpcAdapter();
    let rejectAction!: (err: unknown) => void;
    mock.containerAction = vi.fn(
      () =>
        new Promise<void>((_, reject) => {
          rejectAction = reject;
        }),
    );
    setIpcClient(mock);

    const { containers, error, announcement, pendingActions, refreshContainers, runAction } =
      useContainers(() => 'srv-prod-eu-1');

    await refreshContainers();
    const target = containers.value.find((c) => c.name === 'api-gateway')!;
    expect(target.state).toBe('running');

    const actionPromise = runAction(target.id, 'stop');

    // Immediately reflects optimistic pending state before IPC resolves
    expect(pendingActions.value[target.id]).toBe('stop');
    expect(containers.value.find((c) => c.id === target.id)?.state).toBe('exited');
    expect(announcement.value).toContain('Running stop on api-gateway');

    // Fail the IPC call
    rejectAction(
      new IpcClientError({
        code: 'PERMISSION_DENIED',
        message: 'Role Viewer cannot stop containers.',
        serverId: 'srv-prod-eu-1',
        retryable: false,
      }),
    );

    const ok = await actionPromise;
    expect(ok).toBe(false);
    expect(pendingActions.value[target.id]).toBeUndefined();
    // Rolled back to original running state
    expect(containers.value.find((c) => c.id === target.id)?.state).toBe('running');
    expect(error.value?.code).toBe('PERMISSION_DENIED');
    expect(announcement.value).toContain('Failed to stop container api-gateway');
  });

  it('renders always-focusable ContainerActionMenu trigger and requires explicit confirmation in RemoveContainerDialog', async () => {
    const sampleContainer = {
      id: 'abc123456789',
      name: 'api-gateway',
      image: 'nginx:alpine',
      state: 'running' as const,
      status: 'Up 1h',
      cpuPercent: 1.0,
      memoryUsedBytes: 1024,
      memoryLimitBytes: 2048,
      ports: [],
      createdAt: '2026-11-01T00:00:00Z',
    };

    const menu = mount(ContainerActionMenu, {
      props: { container: sampleContainer },
    });
    const trigger = menu.find('button[aria-label="Actions for api-gateway"]');
    expect(trigger.exists()).toBe(true);
    expect(trigger.attributes('tabindex')).not.toBe('-1');

    const dialog = mount(RemoveContainerDialog, {
      props: { open: true, containers: [sampleContainer] },
      attachTo: document.body,
    });
    await flushPromises();

    const confirmBtn = Array.from(document.body.querySelectorAll('button')).find(
      (b) => b.textContent?.trim() === 'Remove',
    );
    expect(confirmBtn).toBeDefined();
    confirmBtn?.click();
    await flushPromises();

    expect(dialog.emitted('confirm')?.[0]).toEqual([false]);
    dialog.unmount();
  });
});
