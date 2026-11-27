import { createPinia, setActivePinia } from 'pinia';
import { flushPromises, mount } from '@vue/test-utils';
import { describe, expect, it, vi } from 'vitest';
import LogViewer from '@/components/logs/LogViewer.vue';
import { useLogs } from '@/composables/useLogs';
import type { IpcChannel } from '@/services/tauri/channel';
import { IpcClientError, setIpcClient } from '@/services/tauri/client';
import { createMockIpcAdapter } from '@/services/tauri/mockAdapter';
import type { ContainerLogBatch } from '@/types/ipc';

describe('useLogs & LogViewer', () => {
  it('tracks droppedCount on burst truncation, shows stderr count, and calls logsStop on unmount', async () => {
    setActivePinia(createPinia());
    const mock = createMockIpcAdapter();
    let capturedChannel: IpcChannel<ContainerLogBatch> | null = null;
    mock.logsStart = vi.fn(async (_req, ch) => {
      capturedChannel = ch;
      ch.emit({
        sessionId: 'logs-test-1',
        entries: [
          { timestamp: '2026-11-26T10:00:00Z', stream: 'stdout', message: 'booted ok' },
          { timestamp: '2026-11-26T10:00:01Z', stream: 'stderr', message: 'warn disk 85%' },
        ],
        droppedCount: 12,
      });
      return 'logs-test-1';
    });
    const stopSpy = vi.spyOn(mock, 'logsStop');
    setIpcClient(mock);

    const writeText = vi.fn(async () => {});
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText },
    });

    const wrapper = mount(LogViewer, {
      props: {
        serverId: 'srv-prod-eu-1',
        containerId: 'a1f92c84d110',
      },
    });
    await flushPromises();

    expect(capturedChannel).not.toBeNull();
    expect(wrapper.text()).toContain('Live');
    expect(wrapper.text()).toContain('12 dropped');
    expect(wrapper.text()).toContain('booted ok');
    expect(wrapper.text()).toContain('warn disk 85%');

    // Copy visible logs
    const copyBtn = wrapper.find('button[aria-label="Copy visible logs"]');
    await copyBtn.trigger('click');
    await flushPromises();
    expect(writeText).toHaveBeenCalledTimes(1);

    // Filter to stderr only and verify stderr count badge
    const stderrTab = wrapper.findAll('[role="tab"]').find((t) => t.text().includes('stderr'));
    expect(stderrTab).toBeDefined();
    expect(stderrTab!.text()).toContain('1');
    await stderrTab!.trigger('mousedown', { button: 0 });
    await stderrTab!.trigger('click');
    await flushPromises();

    expect(wrapper.text()).toContain('warn disk 85%');
    expect(wrapper.text()).not.toContain('booted ok');

    // Search with no match shows Clear filters action
    const filterInput = wrapper.find('input[aria-label="Filter log lines"]');
    await filterInput.setValue('nonexistent-token');
    await flushPromises();
    expect(wrapper.text()).toContain('No log lines match the current filter.');
    const clearFilterBtn = wrapper
      .findAll('button')
      .find((b) => b.text().trim() === 'Clear filters');
    expect(clearFilterBtn).toBeDefined();
    await clearFilterBtn!.trigger('click');
    await flushPromises();
    expect(wrapper.text()).toContain('booted ok');

    wrapper.unmount();
    await flushPromises();
    expect(stopSpy).toHaveBeenCalledWith('logs-test-1');
  });

  it('shows accurate Connecting, Error, and Disconnected status states instead of false Live', async () => {
    setActivePinia(createPinia());
    const mock = createMockIpcAdapter();
    let resolveStart!: (id: string) => void;
    let rejectStart!: (err: unknown) => void;
    mock.logsStart = vi.fn(
      () =>
        new Promise<string>((resolve, reject) => {
          resolveStart = resolve;
          rejectStart = reject;
        }),
    );
    setIpcClient(mock);

    const wrapper = mount(LogViewer, {
      props: {
        serverId: 'srv-prod-eu-1',
        containerId: 'a1f92c84d110',
      },
    });
    await flushPromises();

    expect(wrapper.text()).toContain('Connecting');
    expect(wrapper.text()).toContain('Connecting stream…');
    expect(wrapper.text()).not.toContain('Live');

    rejectStart(
      new IpcClientError({
        code: 'AGENT_UNAVAILABLE',
        message: 'Stream dropped',
        retryable: true,
      }),
    );
    await flushPromises();
    expect(wrapper.text()).toContain('Error');
    expect(wrapper.text()).toContain('Unable to load container logs.');
    expect(wrapper.text()).not.toContain('No logs emitted yet.');
    expect(wrapper.text()).not.toContain('Live');

    await wrapper.setProps({ serverId: '', containerId: '' });
    await flushPromises();
    expect(wrapper.text()).toContain('Disconnected');

    // Clean up unresolved promise reference if unused
    expect(typeof resolveStart).toBe('function');
    wrapper.unmount();
  });

  it('evicts oldest lines locally when exceeding buffer cap', async () => {
    setActivePinia(createPinia());
    const mock = createMockIpcAdapter();
    mock.logsStart = vi.fn(async (_req, ch) => {
      const entries = Array.from({ length: 80 }, (_, idx) => ({
        timestamp: '2026-11-26T10:00:00Z',
        stream: 'stdout' as const,
        message: `line-${idx}`,
      }));
      ch.emit({ sessionId: 'logs-cap', entries, droppedCount: 0 });
      return 'logs-cap';
    });
    setIpcClient(mock);

    const { entries, droppedCount, start, stop } = useLogs(() => 50);
    await start('srv-1', 'ctr-1');
    expect(entries.value).toHaveLength(50);
    expect(entries.value[0]?.message).toBe('line-30');
    expect(droppedCount.value).toBe(30);
    await stop();
  });

  it('stops log stream if component unmounts while logsStart is in flight', async () => {
    setActivePinia(createPinia());
    const mock = createMockIpcAdapter();
    let resolveStart!: (id: string) => void;
    mock.logsStart = vi.fn(
      () =>
        new Promise<string>((resolve) => {
          resolveStart = resolve;
        }),
    );
    const stopSpy = vi.spyOn(mock, 'logsStop');
    setIpcClient(mock);

    const wrapper = mount(LogViewer, {
      props: {
        serverId: 'srv-prod-eu-1',
        containerId: 'a1f92c84d110',
      },
    });
    await flushPromises();
    wrapper.unmount();

    resolveStart('logs-inflight-1');
    await flushPromises();
    expect(stopSpy).toHaveBeenCalledWith('logs-inflight-1');
  });
});
