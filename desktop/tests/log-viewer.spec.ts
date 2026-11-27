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

  it('allows horizontal scrolling without truncating long lines when Wrap is off and supports fillHeight', async () => {
    setActivePinia(createPinia());
    const mock = createMockIpcAdapter();
    const longLine = `{"msg":"${'x'.repeat(240)}","tail":"END_MARKER"}`;
    mock.logsStart = vi.fn(async (_req, ch) => {
      ch.emit({
        sessionId: 'logs-long-1',
        entries: [{ timestamp: '2026-11-27T09:00:00Z', stream: 'stdout', message: longLine }],
        droppedCount: 0,
      });
      return 'logs-long-1';
    });
    setIpcClient(mock);

    const wrapper = mount(LogViewer, {
      props: {
        serverId: 'srv-prod-eu-1',
        containerId: 'a1f92c84d110',
        fillHeight: true,
      },
    });
    await flushPromises();

    const logViewport = wrapper.find('[role="log"]');
    expect(logViewport.classes()).toContain('overflow-auto');
    expect(logViewport.classes()).toContain('flex-1');
    expect(logViewport.classes()).not.toContain('h-115');

    const row = wrapper.find('[data-index="0"]');
    expect(row.attributes('style')).toContain('width: max-content');
    const messageSpan = row.findAll('span').at(-1)!;
    expect(messageSpan.classes()).toContain('whitespace-pre');
    expect(messageSpan.classes()).not.toContain('truncate');
    expect(messageSpan.text()).toContain('END_MARKER');

    // Enabling Wrap switches row back to 100% wrapped mode
    const wrapBtn = wrapper.findAll('button').find((b) => b.text().trim() === 'Wrap');
    expect(wrapBtn).toBeDefined();
    await wrapBtn!.trigger('click');
    await flushPromises();

    expect(wrapper.find('[role="log"]').classes()).toContain('overflow-x-hidden');
    expect(wrapper.find('[data-index="0"]').attributes('style')).toContain('width: 100%');
    expect(wrapper.find('[data-index="0"]').findAll('span').at(-1)!.classes()).toContain(
      'whitespace-pre-wrap',
    );

    wrapper.unmount();
  });

  it('hydrates persisted logs on start and deduplicates initial tail entries', async () => {
    setActivePinia(createPinia());
    const mock = createMockIpcAdapter();
    const sharedEntry = {
      timestamp: '2026-11-27T09:00:00.000Z',
      stream: 'stdout' as const,
      message: 'persisted line once',
    };
    mock.logsHistory = vi.fn(async () => [sharedEntry]);
    mock.logsStart = vi.fn(async (_req, ch) => {
      ch.emit({
        sessionId: 'logs-hydrate-1',
        entries: [
          sharedEntry,
          {
            timestamp: '2026-11-27T09:00:01.000Z',
            stream: 'stderr',
            message: 'fresh live error',
          },
        ],
        droppedCount: 0,
      });
      return 'logs-hydrate-1';
    });
    setIpcClient(mock);

    const wrapper = mount(LogViewer, {
      props: {
        serverId: 'srv-prod-eu-1',
        containerId: 'a1f92c84d110',
      },
    });
    await flushPromises();

    expect(mock.logsHistory).toHaveBeenCalledTimes(1);
    expect(wrapper.text()).toContain('persisted line once');
    expect(wrapper.text()).toContain('fresh live error');
    expect(wrapper.text().match(/persisted line once/g)?.length).toBe(1);
    wrapper.unmount();
  });

  it('renders ANSI-colored log segments cleanly, filters on visible text, and strips ANSI on copy', async () => {
    setActivePinia(createPinia());
    const mock = createMockIpcAdapter();
    mock.logsStart = vi.fn(async (_req, ch) => {
      ch.emit({
        sessionId: 'logs-ansi-1',
        entries: [
          {
            timestamp: '2026-11-27T12:11:12Z',
            stream: 'stdout',
            message:
              '\u001b[90m2026-11-27T12:11:12Z\u001b[0m \u001b[33mWRN\u001b[0m \u001b[1maliasHeadersStrategy\u001b[0m',
          },
          {
            timestamp: '2026-11-27T12:11:13Z',
            stream: 'stdout',
            message: 'plain access log 200',
          },
        ],
        droppedCount: 0,
      });
      return 'logs-ansi-1';
    });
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

    // Literal escape brackets are stripped and styled spans exist
    expect(wrapper.text()).toContain('2026-11-27T12:11:12Z WRN aliasHeadersStrategy');
    expect(wrapper.text()).not.toContain('[90m');
    expect(wrapper.text()).not.toContain('[33m');

    const row0 = wrapper.find('[data-index="0"]');
    const coloredWrn = row0.findAll('span').find((s) => s.text() === 'WRN');
    expect(coloredWrn).toBeDefined();
    expect(coloredWrn!.attributes('style')).toContain('color:');
    const boldMsg = row0.findAll('span').find((s) => s.text() === 'aliasHeadersStrategy');
    expect(boldMsg?.classes()).toContain('font-semibold');

    // Copy visible outputs clean plain text without ANSI escapes
    await wrapper.find('button[aria-label="Copy visible logs"]').trigger('click');
    await flushPromises();
    expect(writeText).toHaveBeenCalledWith(
      '2026-11-27T12:11:12Z [stdout] 2026-11-27T12:11:12Z WRN aliasHeadersStrategy\n2026-11-27T12:11:13Z [stdout] plain access log 200',
    );

    // Search ignores invisible ANSI code digits ("33") and matches visible text across ANSI boundaries
    const filterInput = wrapper.find('input[aria-label="Filter log lines"]');
    await filterInput.setValue('33');
    await flushPromises();
    expect(wrapper.text()).toContain('No log lines match the current filter.');

    await filterInput.setValue('WRN aliasHeadersStrategy');
    await flushPromises();
    expect(wrapper.text()).toContain('aliasHeadersStrategy');
    expect(wrapper.text()).not.toContain('plain access log 200');

    wrapper.unmount();
  });

  it('highlights the active stderr line when stepping with Next stderr and wraps cleanly', async () => {
    setActivePinia(createPinia());
    const mock = createMockIpcAdapter();
    mock.logsStart = vi.fn(async (_req, ch) => {
      ch.emit({
        sessionId: 'logs-stderr-nav',
        entries: [
          { timestamp: '2026-11-27T12:00:00Z', stream: 'stdout', message: 'info line' },
          { timestamp: '2026-11-27T12:00:01Z', stream: 'stderr', message: 'first error' },
          { timestamp: '2026-11-27T12:00:02Z', stream: 'stdout', message: 'middle info' },
          { timestamp: '2026-11-27T12:00:03Z', stream: 'stderr', message: 'second error' },
        ],
        droppedCount: 0,
      });
      return 'logs-stderr-nav';
    });
    setIpcClient(mock);

    const wrapper = mount(LogViewer, {
      props: {
        serverId: 'srv-prod-eu-1',
        containerId: 'a1f92c84d110',
      },
    });
    await flushPromises();

    const nextStderrBtn = wrapper.find('button[aria-label="Jump to next stderr"]');
    expect(wrapper.findAll('[data-stderr-active="true"]')).toHaveLength(0);

    // First click highlights row 1 ("first error") and shows 1/2
    await nextStderrBtn.trigger('click');
    await flushPromises();
    expect(nextStderrBtn.text()).toContain('1/2');
    expect(wrapper.find('[data-index="1"]').attributes('data-stderr-active')).toBe('true');
    expect(wrapper.find('[data-index="1"]').classes()).toContain('border-l-danger');
    expect(wrapper.find('[data-index="3"]').attributes('data-stderr-active')).toBeUndefined();

    // Second click advances highlight to row 3 ("second error") and shows 2/2
    await nextStderrBtn.trigger('click');
    await flushPromises();
    expect(nextStderrBtn.text()).toContain('2/2');
    expect(wrapper.find('[data-index="1"]').attributes('data-stderr-active')).toBeUndefined();
    expect(wrapper.find('[data-index="3"]').attributes('data-stderr-active')).toBe('true');

    // Third click wraps back to row 1 (1/2)
    await nextStderrBtn.trigger('click');
    await flushPromises();
    expect(nextStderrBtn.text()).toContain('1/2');
    expect(wrapper.find('[data-index="1"]').attributes('data-stderr-active')).toBe('true');

    // Enabling Follow clears the active highlight
    const followBtn = wrapper.findAll('button').find((b) => b.text().trim() === 'Follow');
    await followBtn!.trigger('click');
    await flushPromises();
    expect(wrapper.findAll('[data-stderr-active="true"]')).toHaveLength(0);
    expect(nextStderrBtn.text()).not.toContain('1/2');

    wrapper.unmount();
  });
});
