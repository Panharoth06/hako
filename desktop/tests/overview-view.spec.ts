import { createPinia, setActivePinia } from 'pinia';
import { flushPromises, mount } from '@vue/test-utils';
import { describe, expect, it, vi } from 'vitest';
import OverviewView from '@/features/dashboard/OverviewView.vue';
import { createAppRouter } from '@/router';
import { setIpcClient } from '@/services/tauri/client';
import { createMockIpcAdapter } from '@/services/tauri/mockAdapter';
import { useServerStore } from '@/stores/server';

describe('OverviewView', () => {
  it('renders dynamic server/container aggregates, host disk pressure, and interactive server/event rows', async () => {
    setActivePinia(createPinia());
    const mock = createMockIpcAdapter();
    const connectSpy = vi.spyOn(mock, 'serverConnect');
    setIpcClient(mock);
    const router = createAppRouter(true);
    await router.push('/');
    await router.isReady();

    const wrapper = mount(OverviewView, {
      global: { plugins: [router] },
    });

    // Initially renders skeletons before promises resolve
    expect(wrapper.findAll('[aria-hidden="true"]').length).toBeGreaterThan(0);

    await flushPromises();

    // 2 of 3 mock servers are connected; 1 (edge-node-03) is disconnected
    expect(wrapper.text()).toContain('2 / 3');
    expect(wrapper.text()).toContain('1 disconnected');
    expect(wrapper.text()).toContain('1 unavailable excluded');
    expect(wrapper.text()).toContain('4 running');
    // Normalized against 8 + 16 = 24 connected host cores
    expect(wrapper.text()).toContain('Across 24 host cores');

    // Samples host disk pressure automatically on load via one-shot get_host_metrics (84 GiB / 200 GiB = 42%)
    expect(wrapper.text()).toContain('Host Disk Pressure');
    expect(wrapper.text()).toContain('42%');
    expect(wrapper.text()).toContain('Disk 42%');
    expect(wrapper.text()).not.toContain('Sample in Monitoring');

    // Subsequent store updates immediately reflect updated disk utilization
    const serverStore = useServerStore();
    serverStore.setHostMetricsFrame('srv-prod-eu-1', {
      serverId: 'srv-prod-eu-1',
      timestamp: '2026-11-27T02:00:00Z',
      cpuPercent: 22.5,
      loadAvg1: 1.1,
      loadAvg5: 1.0,
      loadAvg15: 0.9,
      memoryUsedBytes: 8 * 1024 * 1024 * 1024,
      memoryTotalBytes: 32 * 1024 * 1024 * 1024,
      swapUsedBytes: 0,
      swapTotalBytes: 0,
      diskUsedBytes: 160 * 1024 * 1024 * 1024,
      diskTotalBytes: 200 * 1024 * 1024 * 1024,
      networkRxBytesPerSec: 1024,
      networkTxBytesPerSec: 512,
    });
    await flushPromises();
    expect(wrapper.text()).toContain('80%');
    expect(wrapper.text()).toContain('Disk 80%');

    // Inline Connect button for disconnected edge-node-03
    const connectBtn = wrapper.find('button[aria-label="Connect to edge-node-03"]');
    expect(connectBtn.exists()).toBe(true);
    await connectBtn.trigger('click');
    await flushPromises();
    expect(connectSpy).toHaveBeenCalledWith('srv-edge-03');

    // Clicking a Recent Docker Events row navigates to container logs tab
    const eventBtn = wrapper.find('button[aria-label^="Inspect logs for "]');
    expect(eventBtn.exists()).toBe(true);
    await eventBtn.trigger('click');
    await flushPromises();
    expect(router.currentRoute.value.fullPath).toContain('tab=logs');

    wrapper.unmount();
  });

  it('selects server and navigates to /containers when clicking a Server Health row', async () => {
    setActivePinia(createPinia());
    setIpcClient(createMockIpcAdapter());
    const router = createAppRouter(true);
    await router.push('/');
    await router.isReady();

    const wrapper = mount(OverviewView, {
      global: { plugins: [router] },
    });
    await flushPromises();

    const serverStore = useServerStore();
    const rowBtn = wrapper.find('button[aria-label="Open containers for core-worker-02"]');
    expect(rowBtn.exists()).toBe(true);
    await rowBtn.trigger('click');
    await flushPromises();

    expect(serverStore.selectedServerId).toBe('srv-core-mtls');
    expect(router.currentRoute.value.path).toBe('/containers');
    wrapper.unmount();
  });

  it('aggregates live streamed container CPU and memory when containerList returns zeros', async () => {
    setActivePinia(createPinia());
    const mock = createMockIpcAdapter();
    mock.containerList = async (srvId: string) =>
      srvId === 'srv-prod-eu-1'
        ? [
            {
              id: 'ctr-ov-1',
              name: 'api',
              image: 'nginx:alpine',
              state: 'running',
              status: 'Up 1h',
              cpuPercent: 0,
              memoryUsedBytes: 0,
              memoryLimitBytes: 0,
              ports: [],
              createdAt: '2026-11-27T00:00:00Z',
            },
          ]
        : [];
    mock.containerStatsStart = (async (
      _srvId: string,
      ids: string[],
      channel: { emit: (frame: unknown) => void },
    ) => {
      if (ids.includes('ctr-ov-1')) {
        channel.emit({
          containerId: 'ctr-ov-1',
          timestamp: '2026-11-27T15:20:00Z',
          cpuPercent: 12.4,
          memoryUsedBytes: 512 * 1024 * 1024,
          memoryLimitBytes: 2048 * 1024 * 1024,
          networkRxBytesPerSec: 0,
          networkTxBytesPerSec: 0,
          blockReadBytesPerSec: 0,
          blockWriteBytesPerSec: 0,
        });
      }
      return 'ov-stats-1';
    }) as typeof mock.containerStatsStart;
    setIpcClient(mock);

    const router = createAppRouter(true);
    await router.push('/');
    await router.isReady();

    const wrapper = mount(OverviewView, {
      global: { plugins: [router] },
    });
    await flushPromises();

    expect(wrapper.text()).toContain('12.4%');
    expect(wrapper.text()).toContain('512.0 MiB');
    wrapper.unmount();
  });

  it('switches between All Servers and Individual Server scope via serverStore (synced with ServerSwitcher)', async () => {
    setActivePinia(createPinia());
    const mock = createMockIpcAdapter();
    setIpcClient(mock);

    const router = createAppRouter(true);
    await router.push('/');
    await router.isReady();

    const wrapper = mount(OverviewView, {
      global: { plugins: [router] },
      attachTo: document.body,
    });
    await flushPromises();

    // Overview PageHeader stays clean without a duplicate scope toggle
    expect(wrapper.find('[aria-label="Overview scope"]').exists()).toBe(false);

    // Default is All Servers (2/3 connected, 4 running containers across 24 host cores)
    expect(wrapper.text()).toContain('2 / 3');
    expect(wrapper.text()).toContain('4 running');
    expect(wrapper.text()).toContain('Across 24 host cores');

    // Switch to Individual Server (defaults to selected srv-prod-eu-1: 8 cores, 3 running containers)
    const serverStore = useServerStore();
    serverStore.setOverviewScope('single');
    await flushPromises();

    expect(wrapper.text()).toContain('Host Status');
    expect(wrapper.text()).toContain('Host & Workloads');
    expect(wrapper.text()).toContain('3 running');
    expect(wrapper.text()).toContain('Across 8 host cores');
    expect(wrapper.text()).toContain('Ubuntu 24.04.1 LTS');
    expect(wrapper.text()).toContain('api-gateway');
    expect(wrapper.text()).not.toContain('valkey-cache');

    // Selecting core-worker-02 shows only core-worker-02 metrics
    serverStore.selectServer('srv-core-mtls');
    await flushPromises();

    expect(wrapper.text()).toContain('1 running');
    expect(wrapper.text()).toContain('Across 16 host cores');
    expect(wrapper.text()).toContain('valkey-cache');
    expect(wrapper.text()).not.toContain('api-gateway');

    // Selecting disconnected edge-node-03 renders ServerDisconnectedState with Connect action
    serverStore.selectServer('srv-edge-03');
    await flushPromises();
    expect(wrapper.text()).toContain('edge-node-03 is disconnected');

    // Switching back to All Servers restores fleet aggregates
    serverStore.setOverviewScope('all');
    await flushPromises();

    expect(wrapper.text()).toContain('2 / 3');
    expect(wrapper.text()).toContain('4 running');
    wrapper.unmount();
  });

  it('hydrates persisted Docker events on mount and deduplicates live duplicates', async () => {
    setActivePinia(createPinia());
    const baseClient = createMockIpcAdapter();
    const persistedEvt = {
      id: 'evt-persisted-1',
      serverId: 'srv-prod-eu-1',
      serverName: 'prod-eu-1',
      type: 'container' as const,
      action: 'restart',
      actorName: 'persisted-api',
      actorId: 'c-persisted-1',
      timestamp: '2026-11-27T08:00:00Z',
    };
    const spyClient: typeof baseClient = {
      ...baseClient,
      dockerEventsHistory: vi.fn(async () => [persistedEvt]),
      dockerEventsStart: vi.fn(async (serverId, channel) => {
        if (serverId === 'srv-prod-eu-1') {
          channel.emit(persistedEvt);
          channel.emit({
            id: 'evt-live-1',
            serverId: 'srv-prod-eu-1',
            serverName: 'prod-eu-1',
            type: 'container',
            action: 'start',
            actorName: 'live-worker',
            actorId: 'c-live-1',
            timestamp: '2026-11-27T08:05:00Z',
          });
        }
        return `events-${serverId}`;
      }),
    };
    setIpcClient(spyClient);
    const router = createAppRouter(true);
    await router.push('/');
    await router.isReady();

    const wrapper = mount(OverviewView, {
      global: { plugins: [router] },
      attachTo: document.body,
    });
    await flushPromises();

    expect(spyClient.dockerEventsHistory).toHaveBeenCalledTimes(1);
    const text = wrapper.text();
    expect(text).toContain('persisted-api');
    expect(text).toContain('live-worker');
    expect(text.match(/persisted-api/g)?.length).toBe(1);
    wrapper.unmount();
  });

  it('hydrates disk pressure from persisted history and falls back to Monitoring prompt when one-shot sampling fails', async () => {
    setActivePinia(createPinia());
    const baseClient = createMockIpcAdapter();
    const failSampleClient: typeof baseClient = {
      ...baseClient,
      hostMetricsHistory: vi.fn(async (srvId: string) =>
        srvId === 'srv-prod-eu-1'
          ? [
              {
                serverId: 'srv-prod-eu-1',
                timestamp: '2026-11-27T07:55:00Z',
                cpuPercent: 18,
                loadAvg1: 0.7,
                loadAvg5: 0.6,
                loadAvg15: 0.5,
                memoryUsedBytes: 4 * 1024 * 1024 * 1024,
                memoryTotalBytes: 16 * 1024 * 1024 * 1024,
                swapUsedBytes: 0,
                swapTotalBytes: 0,
                diskUsedBytes: 120 * 1024 * 1024 * 1024,
                diskTotalBytes: 200 * 1024 * 1024 * 1024,
                networkRxBytesPerSec: 0,
                networkTxBytesPerSec: 0,
              },
            ]
          : [],
      ),
      hostMetricsSample: vi.fn(async () => {
        throw new Error('temporary rpc error');
      }),
    };
    setIpcClient(failSampleClient);

    const router = createAppRouter(true);
    await router.push('/');
    await router.isReady();

    const wrapper = mount(OverviewView, {
      global: { plugins: [router] },
    });
    await flushPromises();

    // Hydrated srv-prod-eu-1 from persisted history (60%) even though sample RPC failed
    expect(wrapper.text()).toContain('60%');
    expect(wrapper.text()).not.toContain('Sample in Monitoring');

    // When neither history nor sample has disk bytes, falls back cleanly to Sample in Monitoring
    const serverStore = useServerStore();
    serverStore.latestHostMetricsByServer = {};
    await flushPromises();
    expect(wrapper.text()).toContain('Sample in Monitoring');
    wrapper.unmount();
  });

  it('constrains long Docker event actions inside the event list without horizontal overflow', async () => {
    setActivePinia(createPinia());
    const baseClient = createMockIpcAdapter();
    const longAction =
      'exec_start: /bin/sh -c wget -qO- http://127.0.0.1:8088/api/status >/dev/null || exit 1';
    const spyClient: typeof baseClient = {
      ...baseClient,
      dockerEventsHistory: vi.fn(async () => [
        {
          id: 'evt-long-1',
          serverId: 'srv-prod-eu-1',
          serverName: 'prod-eu-1',
          type: 'container',
          action: longAction,
          actorName: 'webmail',
          actorId: '33adad24b530',
          timestamp: '2026-11-27T08:05:00Z',
        },
      ]),
    };
    setIpcClient(spyClient);

    const router = createAppRouter(true);
    await router.push('/');
    await router.isReady();

    const wrapper = mount(OverviewView, {
      global: { plugins: [router] },
    });
    await flushPromises();

    const evtBtn = wrapper.find('button[aria-label="Inspect logs for webmail on prod-eu-1"]');
    expect(evtBtn.exists()).toBe(true);
    const badge = evtBtn.find('[title="' + longAction + '"]');
    expect(badge.exists()).toBe(true);
    expect(badge.classes()).toContain('max-w-full');
    expect(badge.find('span.truncate').text()).toBe(longAction);
    const list = evtBtn.element.closest('ul');
    expect(list?.className).toContain('overflow-x-hidden');
    wrapper.unmount();
  });

  it('sorts Host & Workloads by CPU/Mem and filters noisy healthcheck exec events in Lifecycle mode', async () => {
    setActivePinia(createPinia());
    const baseClient = createMockIpcAdapter();
    const spyClient: typeof baseClient = {
      ...baseClient,
      containerStatsStart: vi.fn(async () => 'stats-noop'),
      containerList: async (srvId: string) =>
        srvId === 'srv-prod-eu-1'
          ? [
              {
                id: 'ctr-cpu-top',
                name: 'cpu-heavy',
                image: 'ghcr.io/acme/worker:1.0@sha256:abcdef123456',
                state: 'running',
                status: 'Up 2d (healthy)',
                cpuPercent: 18.5,
                memoryUsedBytes: 64 * 1024 * 1024,
                memoryLimitBytes: 512 * 1024 * 1024,
                ports: [],
                createdAt: '2026-11-27T00:00:00Z',
                composeProject: 'mail',
              },
              {
                id: 'ctr-mem-top',
                name: 'mem-heavy',
                image: 'postgres:17-alpine',
                state: 'running',
                status: 'Up 2d',
                cpuPercent: 1.2,
                memoryUsedBytes: 768 * 1024 * 1024,
                memoryLimitBytes: 0,
                ports: [],
                createdAt: '2026-11-27T00:00:00Z',
              },
            ]
          : [],
      dockerEventsHistory: vi.fn(async () => [
        {
          id: 'evt-exec-1',
          serverId: 'srv-prod-eu-1',
          serverName: 'prod-eu-1',
          type: 'container',
          action: 'exec_start: /bin/sh -c pg_isready',
          actorName: 'mem-heavy',
          actorId: 'ctr-mem-top',
          timestamp: '2026-11-27T08:06:00Z',
        },
        {
          id: 'evt-start-1',
          serverId: 'srv-prod-eu-1',
          serverName: 'prod-eu-1',
          type: 'container',
          action: 'start',
          actorName: 'cpu-heavy',
          actorId: 'ctr-cpu-top',
          timestamp: '2026-11-27T08:05:00Z',
        },
      ]),
    };
    setIpcClient(spyClient);

    const router = createAppRouter(true);
    await router.push('/');
    await router.isReady();

    const wrapper = mount(OverviewView, {
      global: { plugins: [router] },
      attachTo: document.body,
    });
    await flushPromises();

    const serverStore = useServerStore();
    serverStore.setOverviewScope('single');
    await flushPromises();

    const workloadButtons = () =>
      wrapper
        .findAll('button[aria-label^="Inspect container "]')
        .map((btn) => btn.attributes('aria-label'));
    expect(workloadButtons()).toEqual([
      'Inspect container cpu-heavy',
      'Inspect container mem-heavy',
    ]);
    // Image digest stripped for readability and compose badge shown
    expect(wrapper.text()).toContain('ghcr.io/acme/worker:1.0');
    expect(wrapper.text()).not.toContain('@sha256:abcdef123456');
    expect(wrapper.text()).toContain('mail');

    // Switch workload sort to Mem
    const sortGroup = wrapper.find('[role="radiogroup"][aria-label="Sort workloads by"]');
    const memRadio = sortGroup.findAll('[role="radio"]').find((r) => r.text() === 'Mem');
    expect(memRadio).toBeDefined();
    await memRadio!.trigger('click');
    await flushPromises();

    expect(workloadButtons()).toEqual([
      'Inspect container mem-heavy',
      'Inspect container cpu-heavy',
    ]);

    // Filter Docker events to Lifecycle -> hides exec_start probe
    expect(wrapper.text()).toContain('exec_start: /bin/sh -c pg_isready');
    const eventGroup = wrapper.find('[role="radiogroup"][aria-label="Filter Docker events"]');
    const lifecycleRadio = eventGroup
      .findAll('[role="radio"]')
      .find((r) => r.text() === 'Lifecycle');
    expect(lifecycleRadio).toBeDefined();
    await lifecycleRadio!.trigger('click');
    await flushPromises();

    expect(wrapper.text()).not.toContain('exec_start: /bin/sh -c pg_isready');
    expect(wrapper.text()).toContain('start');
    wrapper.unmount();
  });

  it('preserves lifecycle events when 50+ healthcheck exec events arrive', async () => {
    setActivePinia(createPinia());
    const baseClient = createMockIpcAdapter();
    const execBurst = Array.from({ length: 55 }, (_, idx) => ({
      id: `evt-exec-burst-${idx}`,
      serverId: 'srv-prod-eu-1',
      serverName: 'prod-eu-1',
      type: 'container',
      action: 'exec_start: /bin/sh -c true',
      actorName: 'probe-svc',
      actorId: 'ctr-probe',
      timestamp: new Date(Date.UTC(2026, 10, 27, 9, 0, idx)).toISOString(),
    }));
    const lifecycleEvt = {
      id: 'evt-real-restart',
      serverId: 'srv-prod-eu-1',
      serverName: 'prod-eu-1',
      type: 'container',
      action: 'restart',
      actorName: 'core-api',
      actorId: 'ctr-core-api',
      timestamp: '2026-11-27T08:50:00Z',
    };
    const spyClient: typeof baseClient = {
      ...baseClient,
      dockerEventsHistory: vi.fn(async () => [...execBurst.reverse(), lifecycleEvt]),
    };
    setIpcClient(spyClient);

    const router = createAppRouter(true);
    await router.push('/');
    await router.isReady();

    const wrapper = mount(OverviewView, {
      global: { plugins: [router] },
    });
    await flushPromises();

    const eventGroup = wrapper.find('[role="radiogroup"][aria-label="Filter Docker events"]');
    const lifecycleRadio = eventGroup
      .findAll('[role="radio"]')
      .find((r) => r.text() === 'Lifecycle');
    await lifecycleRadio!.trigger('click');
    await flushPromises();

    expect(wrapper.text()).toContain('core-api');
    expect(wrapper.text()).toContain('restart');
    wrapper.unmount();
  });

  it('orders merged Docker events strictly newest-first across history and live streams', async () => {
    setActivePinia(createPinia());
    const baseClient = createMockIpcAdapter();
    const spyClient: typeof baseClient = {
      ...baseClient,
      dockerEventsHistory: vi.fn(async () => [
        {
          id: 'evt-older',
          serverId: 'srv-prod-eu-1',
          serverName: 'prod-eu-1',
          type: 'container',
          action: 'exec_create',
          actorName: 'older-svc',
          actorId: 'c-older',
          timestamp: '2026-11-27T08:00:00Z',
        },
        {
          id: 'evt-newest-history',
          serverId: 'srv-prod-eu-1',
          serverName: 'prod-eu-1',
          type: 'container',
          action: 'exec_die',
          actorName: 'newest-history-svc',
          actorId: 'c-newest-history',
          timestamp: '2026-11-27T08:10:00Z',
        },
      ]),
      dockerEventsStart: vi.fn(async (serverId, channel) => {
        if (serverId === 'srv-prod-eu-1') {
          channel.emit({
            id: 'evt-mid-live',
            serverId: 'srv-prod-eu-1',
            serverName: 'prod-eu-1',
            type: 'container',
            action: 'start',
            actorName: 'mid-live-svc',
            actorId: 'c-mid-live',
            timestamp: '2026-11-27T08:05:00Z',
          });
        }
        return `events-${serverId}`;
      }),
    };
    setIpcClient(spyClient);

    const router = createAppRouter(true);
    await router.push('/');
    await router.isReady();

    const wrapper = mount(OverviewView, {
      global: { plugins: [router] },
    });
    await flushPromises();

    const items = wrapper.findAll('button[aria-label^="Inspect logs for "]');
    expect(items.map((el) => el.attributes('aria-label'))).toEqual([
      'Inspect logs for newest-history-svc on prod-eu-1',
      'Inspect logs for mid-live-svc on prod-eu-1',
      'Inspect logs for older-svc on prod-eu-1',
    ]);

    // Semantic StatusDot & Badge colors apply to exec_die (warning), start (success), and exec_create (success)
    expect(items[0]!.html()).toContain('bg-warning');
    expect(items[1]!.html()).toContain('bg-success');
    expect(items[2]!.html()).toContain('bg-success');
    wrapper.unmount();
  });
});
