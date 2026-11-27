import { createPinia, setActivePinia } from 'pinia';
import { flushPromises, mount } from '@vue/test-utils';
import { describe, expect, it, vi } from 'vitest';
import MonitoringView from '@/features/monitoring/MonitoringView.vue';
import { setIpcClient } from '@/services/tauri/client';
import { createMockIpcAdapter } from '@/services/tauri/mockAdapter';
import { useConnectionStore } from '@/stores/connection';
import { usePreferencesStore } from '@/stores/preferences';
import { useServerStore } from '@/stores/server';

describe('MonitoringView timeline controls', () => {
  it('defaults to 1m timeline, switches presets without restarting the stream, and retains samples across remount', async () => {
    setActivePinia(createPinia());
    const mock = createMockIpcAdapter();
    const startSpy = vi.spyOn(mock, 'hostMetricsStart');
    setIpcClient(mock);

    const prefs = usePreferencesStore();
    await prefs.initPreferences();
    expect(prefs.metricsTimelineMinutes).toBe(1);

    const serverStore = useServerStore();
    const connectionStore = useConnectionStore();
    const servers = await mock.serverList();
    serverStore.setServers(servers);
    serverStore.selectServer('srv-prod-eu-1');
    connectionStore.setStatus({ serverId: 'srv-prod-eu-1', state: 'CONNECTED' });

    const wrapper = mount(MonitoringView, { attachTo: document.body });
    await flushPromises();

    expect(wrapper.text()).toContain('1m timeline');
    expect(startSpy).toHaveBeenCalledTimes(1);

    const group = wrapper.find('[role="radiogroup"][aria-label="Monitoring timeline window"]');
    expect(group.exists()).toBe(true);

    const radios = group.findAll('[role="radio"]');
    expect(radios.map((r) => r.text())).toEqual(['1m', '5m', '15m', '30m', '1h']);

    const radio1m = radios.find((r) => r.text() === '1m');
    expect(radio1m?.attributes('aria-checked')).toBe('true');

    const radio15m = radios.find((r) => r.text() === '15m');
    expect(radio15m).toBeDefined();
    await radio15m!.trigger('click');
    await flushPromises();
    expect(prefs.metricsTimelineMinutes).toBe(15);
    expect(wrapper.text()).toContain('15m timeline');
    expect(radio15m!.attributes('aria-checked')).toBe('true');

    const radio30m = radios.find((r) => r.text() === '30m');
    expect(radio30m).toBeDefined();
    await radio30m!.trigger('click');
    await flushPromises();

    expect(prefs.metricsTimelineMinutes).toBe(30);
    expect(wrapper.text()).toContain('30m timeline');
    expect(radio30m!.attributes('aria-checked')).toBe('true');
    // Switching timeline window must not restart the backend host metrics stream
    expect(startSpy).toHaveBeenCalledTimes(1);

    // Unmount and remount retains previously collected samples immediately
    wrapper.unmount();
    await flushPromises();

    const remounted = mount(MonitoringView, { attachTo: document.body });
    await flushPromises();
    expect(remounted.text()).toContain('30m timeline');
    expect(remounted.text()).toContain('Load Average');
    remounted.unmount();
  });

  it('rounds Host CPU percentages to 1 decimal place and slices cleanly by 1m vs 15m preset', async () => {
    setActivePinia(createPinia());
    const mock = createMockIpcAdapter();
    let capturedChannel: { emit: (frame: unknown) => void } | null = null;
    mock.hostMetricsStart = vi.fn(async (_serverId, _interval, channel) => {
      capturedChannel = channel as unknown as { emit: (frame: unknown) => void };
      return 'host-fit-round-1';
    });
    setIpcClient(mock);

    const prefs = usePreferencesStore();
    await prefs.initPreferences();
    expect(prefs.metricsTimelineMinutes).toBe(1);

    const serverStore = useServerStore();
    const connectionStore = useConnectionStore();
    serverStore.setServers(await mock.serverList());
    serverStore.selectServer('srv-core-mtls');
    connectionStore.setStatus({ serverId: 'srv-core-mtls', state: 'CONNECTED' });

    const wrapper = mount(MonitoringView, { attachTo: document.body });
    await flushPromises();
    expect(capturedChannel).not.toBeNull();

    const baseMs = Date.parse('2026-11-27T15:15:00.000Z');
    const emit = (offsetMs: number, cpuPercent: number) => {
      capturedChannel!.emit({
        serverId: 'srv-core-mtls',
        timestamp: new Date(baseMs + offsetMs).toISOString(),
        cpuPercent,
        loadAvg1: 0.6,
        loadAvg5: 0.33,
        loadAvg15: 0.18,
        memoryUsedBytes: 47 * 1024 * 1024,
        memoryTotalBytes: 100 * 1024 * 1024,
        swapUsedBytes: 0,
        swapTotalBytes: 0,
        diskUsedBytes: 22 * 1024 * 1024,
        diskTotalBytes: 86 * 1024 * 1024,
        networkRxBytesPerSec: 8500,
        networkTxBytesPerSec: 8600,
      });
    };

    emit(0, 10.9373408749217);
    emit(8 * 60_000, 1.7587939698492463); // 8m apart (> 1m default, < 15m preset)
    await flushPromises();

    // Default 1m mode includes only samples inside the last 1m (rounded peak 1.8%)
    expect(wrapper.text()).toContain('1.8%');
    expect(wrapper.text()).not.toContain('1.7587939698492463%');
    expect(wrapper.text()).not.toContain('10.9373408749217%');
    expect(wrapper.text()).toContain('peak 1.8%');
    expect(wrapper.text()).toContain('1m timeline');

    // Switching to 15m reveals the earlier 10.9% sample from 8m ago
    const radio15m = wrapper.findAll('[role="radio"]').find((r) => r.text() === '15m');
    await radio15m!.trigger('click');
    await flushPromises();
    expect(wrapper.text()).toContain('peak 10.9%');
    expect(wrapper.text()).toContain('15m timeline');

    // Switching back to 1m returns to the last 1 minute
    const radio1m = wrapper.findAll('[role="radio"]').find((r) => r.text() === '1m');
    await radio1m!.trigger('click');
    await flushPromises();

    expect(wrapper.text()).toContain('peak 1.8%');
    expect(wrapper.text()).toContain('1m timeline');
    wrapper.unmount();
  });

  it('displays live hako-agent RSS against 50 MiB ceiling and CPU% in summary strip', async () => {
    setActivePinia(createPinia());
    const mock = createMockIpcAdapter();
    setIpcClient(mock);

    const prefs = usePreferencesStore();
    await prefs.initPreferences();
    const serverStore = useServerStore();
    const connectionStore = useConnectionStore();
    serverStore.setServers(await mock.serverList());
    serverStore.selectServer('srv-prod-eu-1');
    connectionStore.setStatus('srv-prod-eu-1', 'CONNECTED');

    const wrapper = mount(MonitoringView, { attachTo: document.body });
    await flushPromises();

    expect(wrapper.text()).toContain('Agent Usage');
    expect(wrapper.text()).toContain('/ 50 MiB');
    expect(wrapper.text()).toContain('CPU');
    wrapper.unmount();
  });
});
