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

    // Before /monitoring is visited, guides toward Monitoring without spawning extra streams
    expect(wrapper.text()).toContain('Host Disk Pressure');
    expect(wrapper.text()).toContain('Sample in Monitoring');

    // Once host metrics are cached in serverStore, displays disk utilization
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
});
