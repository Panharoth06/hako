import { createPinia, setActivePinia } from 'pinia';
import { flushPromises, mount } from '@vue/test-utils';
import { describe, expect, it, vi } from 'vitest';
import ContainerInspectTab from '@/components/containers/ContainerInspectTab.vue';
import ContainerDetailView from '@/features/containers/ContainerDetailView.vue';
import { createAppRouter } from '@/router';
import { setIpcClient } from '@/services/tauri/client';
import { createMockIpcAdapter } from '@/services/tauri/mockAdapter';
import type { ContainerDetails } from '@/types/ipc';

function makeDetails(id: string): ContainerDetails {
  return {
    id,
    name: `svc-${id}`,
    image: 'ghcr.io/acme/svc:1.0',
    state: 'running',
    status: 'Up 2d',
    createdAt: '2026-11-20T00:00:00Z',
    command: ['/app/server'],
    entrypoint: ['/sbin/tini'],
    workingDir: '/app',
    restartPolicy: 'unless-stopped',
    ports: [],
    mounts: [],
    networks: [],
    env: [
      { key: 'NODE_ENV', value: 'production', sensitive: false },
      { key: 'POSTGRES_PASSWORD', value: 'super-secret-db-pass', sensitive: true },
    ],
    labels: {},
  };
}

describe('ContainerDetailView & ContainerInspectTab', () => {
  it('masks sensitive env vars by default, reveals on click, and resets on container change', async () => {
    const wrapper = mount(ContainerInspectTab, {
      props: { details: makeDetails('ctr-1') },
    });

    const table = wrapper.find('table');
    expect(table.classes()).toContain('table-fixed');
    expect(wrapper.findAll('colgroup col')).toHaveLength(3);

    expect(wrapper.text()).toContain('production');
    expect(wrapper.text()).not.toContain('super-secret-db-pass');
    expect(wrapper.text()).toContain('••••••••');

    const revealBtn = wrapper.find('button[aria-label="Reveal POSTGRES_PASSWORD"]');
    expect(revealBtn.exists()).toBe(true);
    expect(revealBtn.classes()).toContain('min-w-20');
    expect(revealBtn.text()).toContain('Reveal');
    expect(revealBtn.attributes('aria-pressed')).toBe('false');
    await revealBtn.trigger('click');

    expect(wrapper.text()).toContain('super-secret-db-pass');
    const hideBtn = wrapper.find('button[aria-label="Hide POSTGRES_PASSWORD"]');
    expect(hideBtn.exists()).toBe(true);
    expect(hideBtn.text()).toContain('Hide');
    expect(hideBtn.attributes('aria-pressed')).toBe('true');

    // Clicking Hide masks the value again and toggles back to Reveal
    await hideBtn.trigger('click');
    expect(wrapper.text()).not.toContain('super-secret-db-pass');
    expect(wrapper.find('button[aria-label="Reveal POSTGRES_PASSWORD"]').exists()).toBe(true);

    // Reveal again, then verify switching selected container resets reveal state
    await wrapper.find('button[aria-label="Reveal POSTGRES_PASSWORD"]').trigger('click');
    expect(wrapper.text()).toContain('super-secret-db-pass');
    await wrapper.setProps({ details: makeDetails('ctr-2') });
    await flushPromises();
    expect(wrapper.text()).not.toContain('super-secret-db-pass');
    expect(wrapper.text()).toContain('••••••••');
    expect(wrapper.find('button[aria-label="Reveal POSTGRES_PASSWORD"]').exists()).toBe(true);
  });

  it('loads ContainerDetailView with accessible tabs', async () => {
    setActivePinia(createPinia());
    setIpcClient(createMockIpcAdapter());
    const router = createAppRouter(true);
    await router.push('/containers/srv-prod-eu-1/a1f92c84d110');
    await router.isReady();

    const wrapper = mount(ContainerDetailView, {
      global: { plugins: [router] },
    });
    await flushPromises();

    expect(wrapper.text()).toContain('traefik-ingress');
    const tabs = wrapper.findAll('[role="tab"]');
    expect(tabs.map((t) => t.text())).toEqual([
      'Overview',
      'Logs',
      'Terminal',
      'Statistics',
      'Inspect',
    ]);
    wrapper.unmount();
  });

  it('syncs ?tab= query param and guards stopped containers on Terminal tab with Start & Open Shell', async () => {
    setActivePinia(createPinia());
    const mock = createMockIpcAdapter();
    let resolveStart!: () => void;
    const origAction = mock.containerAction;
    mock.containerAction = vi.fn(
      (srvId, ctrId, action, opts) =>
        new Promise<void>((resolve) => {
          resolveStart = () => {
            void origAction(srvId, ctrId, action, opts).then(resolve);
          };
        }),
    );
    const terminalOpenSpy = vi.spyOn(mock, 'terminalOpen');
    setIpcClient(mock);
    const router = createAppRouter(true);
    // billing-worker (d4c65f17a443...) is exited in mockAdapter
    await router.push('/containers/srv-prod-eu-1/d4c65f17a443?tab=terminal');
    await router.isReady();

    const wrapper = mount(ContainerDetailView, {
      global: { plugins: [router] },
    });
    await flushPromises();

    expect(wrapper.text()).toContain(
      'Container is stopped — start it to open an interactive shell.',
    );
    const startBtn = wrapper.findAll('button').find((b) => b.text().includes('Start & Open Shell'));
    expect(startBtn).toBeDefined();

    await startBtn!.trigger('click');
    await flushPromises();

    // terminalOpen must NOT be called before containerAction('start') resolves
    expect(terminalOpenSpy).not.toHaveBeenCalled();

    resolveStart();
    await flushPromises();

    // Once started, ContainerTerminal mounts once without double-opening a session
    expect(terminalOpenSpy).toHaveBeenCalledTimes(1);
    expect(wrapper.text()).not.toContain(
      'Container is stopped — start it to open an interactive shell.',
    );
    expect(wrapper.text()).toContain('billing-worker #1');
    wrapper.unmount();
  });

  it('defaults Statistics tab to 1m rolling window and switches presets without restarting stream', async () => {
    setActivePinia(createPinia());
    const mock = createMockIpcAdapter();
    const statsSpy = vi.spyOn(mock, 'containerStatsStart');
    setIpcClient(mock);
    const router = createAppRouter(true);
    await router.push('/containers/srv-prod-eu-1/a1f92c84d110?tab=statistics');
    await router.isReady();

    const wrapper = mount(ContainerDetailView, {
      global: { plugins: [router] },
    });
    await flushPromises();

    expect(statsSpy).toHaveBeenCalledTimes(1);
    expect(wrapper.text()).toContain('1m rolling window');
    const group = wrapper.find(
      '[role="radiogroup"][aria-label="Container statistics timeline window"]',
    );
    expect(group.exists()).toBe(true);
    const radios = group.findAll('[role="radio"]');
    expect(radios.map((r) => r.text())).toEqual(['1m', '5m', '15m', '30m', '1h']);
    expect(radios[0]?.attributes('aria-checked')).toBe('true');

    await radios[1]!.trigger('click');
    await flushPromises();
    expect(wrapper.text()).toContain('5m rolling window');
    expect(statsSpy).toHaveBeenCalledTimes(1);
    wrapper.unmount();
  });

  it('gives ContainerDetailView logs and terminal tabs full-height layout', async () => {
    setActivePinia(createPinia());
    setIpcClient(createMockIpcAdapter());
    const router = createAppRouter(true);
    await router.push('/containers/srv-prod-eu-1/a1f92c84d110?tab=logs');
    await router.isReady();

    expect(router.currentRoute.value.meta.fullHeight).toBe(true);

    const wrapper = mount(ContainerDetailView, {
      global: { plugins: [router] },
    });
    await flushPromises();

    const logViewport = wrapper.find('[role="log"][aria-label="Container logs"]');
    expect(logViewport.exists()).toBe(true);
    expect(logViewport.classes()).toContain('flex-1');
    expect(logViewport.classes()).not.toContain('h-115');

    await router.push('/containers/srv-prod-eu-1/a1f92c84d110?tab=terminal');
    await flushPromises();

    const termContainer = wrapper.find('.dv-terminal');
    expect(termContainer.exists()).toBe(true);
    expect(termContainer.classes()).toContain('flex-1');
    expect(termContainer.classes()).not.toContain('h-115');

    wrapper.unmount();
  });
});
