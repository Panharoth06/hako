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
  it('defaults to 15m timeline, switches presets without restarting the stream, and retains samples across remount', async () => {
    setActivePinia(createPinia());
    const mock = createMockIpcAdapter();
    const startSpy = vi.spyOn(mock, 'hostMetricsStart');
    setIpcClient(mock);

    const prefs = usePreferencesStore();
    await prefs.initPreferences();
    expect(prefs.metricsTimelineMinutes).toBe(15);

    const serverStore = useServerStore();
    const connectionStore = useConnectionStore();
    const servers = await mock.serverList();
    serverStore.setServers(servers);
    serverStore.selectServer('srv-prod-eu-1');
    connectionStore.setStatus({ serverId: 'srv-prod-eu-1', state: 'CONNECTED' });

    const wrapper = mount(MonitoringView, { attachTo: document.body });
    await flushPromises();

    expect(wrapper.text()).toContain('15m timeline');
    expect(startSpy).toHaveBeenCalledTimes(1);

    const group = wrapper.find('[role="radiogroup"][aria-label="Monitoring timeline window"]');
    expect(group.exists()).toBe(true);

    const radios = group.findAll('[role="radio"]');
    expect(radios.map((r) => r.text())).toEqual(['Fit', '5m', '15m', '30m', '1h']);

    const radio15m = radios.find((r) => r.text() === '15m');
    expect(radio15m?.attributes('aria-checked')).toBe('true');

    const radioFit = radios.find((r) => r.text() === 'Fit');
    expect(radioFit).toBeDefined();
    await radioFit!.trigger('click');
    await flushPromises();
    expect(wrapper.text()).toContain('Collected span');
    expect(radioFit!.attributes('aria-checked')).toBe('true');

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
});
