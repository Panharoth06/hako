import { createPinia, setActivePinia } from 'pinia';
import { flushPromises, mount } from '@vue/test-utils';
import { describe, expect, it, vi } from 'vitest';
import ContainerRow from '@/components/containers/ContainerRow.vue';
import ContainersView from '@/features/containers/ContainersView.vue';
import LogsView from '@/features/logs/LogsView.vue';
import MonitoringView from '@/features/monitoring/MonitoringView.vue';
import TerminalView from '@/features/terminal/TerminalView.vue';
import { createAppRouter } from '@/router';
import { IpcClientError, setIpcClient } from '@/services/tauri/client';
import { createMockIpcAdapter } from '@/services/tauri/mockAdapter';
import { useConnectionStore } from '@/stores/connection';
import { useServerStore } from '@/stores/server';
import type { Container } from '@/types/ipc';

function makeManyContainers(count: number): Container[] {
  return Array.from({ length: count }, (_, idx) => ({
    id: `ctr-${String(idx).padStart(4, '0')}abcdef1234567890`,
    name: `worker-${String(idx).padStart(3, '0')}`,
    image: idx % 2 === 0 ? 'ghcr.io/acme/worker:1.0' : 'nginx:alpine',
    state: idx % 3 === 0 ? 'exited' : 'running',
    status: idx % 3 === 0 ? 'Exited (0)' : 'Up 2 days',
    cpuPercent: Number(((idx % 20) + 0.5).toFixed(1)),
    memoryUsedBytes: (64 + idx) * 1024 * 1024,
    memoryLimitBytes: 512 * 1024 * 1024,
    ports: [],
    createdAt: '2026-11-20T00:00:00.000Z',
  }));
}

describe('ContainersView (Virtualized Explorer)', () => {
  it('virtualizes 150 containers, filters by search, and supports keyboard navigation', async () => {
    setActivePinia(createPinia());
    const mock = createMockIpcAdapter();
    mock.containerList = async () => makeManyContainers(150);
    setIpcClient(mock);

    const serverStore = useServerStore();
    serverStore.upsertServer({
      id: 'srv-1',
      name: 'prod-1',
      transportMode: 'ssh',
      host: '10.0.0.1',
      port: 22,
      sshUser: 'deploy',
      enabled: true,
      createdAt: '2026-11-01T00:00:00Z',
      updatedAt: '2026-11-01T00:00:00Z',
    });

    const router = createAppRouter(true);
    await router.push('/containers');
    await router.isReady();

    const wrapper = mount(ContainersView, {
      global: { plugins: [router] },
      attachTo: document.body,
    });
    await flushPromises();

    // Virtualizer keeps DOM nodes small instead of rendering all 150 rows at once
    const renderedRows = wrapper.findAll('[role="grid"] [role="row"]');
    expect(renderedRows.length).toBeGreaterThan(0);
    expect(renderedRows.length).toBeLessThan(150);

    // Roving tabindex across rows with ArrowDown / ArrowUp
    const firstRow = renderedRows[0]!;
    const secondRow = renderedRows[1]!;
    expect(firstRow.attributes('tabindex')).toBe('0');
    expect(secondRow.attributes('tabindex')).toBe('-1');
    await firstRow.trigger('keydown', { key: 'ArrowDown' });
    await flushPromises();
    expect(firstRow.attributes('tabindex')).toBe('-1');
    expect(secondRow.attributes('tabindex')).toBe('0');

    // Select a container, then switch server -> selection clears
    const rowCheckbox = secondRow.find('button[role="checkbox"]');
    await rowCheckbox.trigger('click');
    await flushPromises();
    expect(wrapper.text()).toContain('Remove (1)');

    serverStore.upsertServer({
      id: 'srv-2',
      name: 'prod-2',
      transportMode: 'ssh',
      host: '10.0.0.2',
      port: 22,
      sshUser: 'deploy',
      enabled: true,
      createdAt: '2026-11-01T00:00:00Z',
      updatedAt: '2026-11-01T00:00:00Z',
    });
    serverStore.selectServer('srv-2');
    await flushPromises();
    expect(wrapper.text()).not.toContain('Remove (1)');

    serverStore.selectServer('srv-1');
    await flushPromises();

    // Search narrows down to exact match
    const searchInput = wrapper.find('input[aria-label="Search containers"]');
    await searchInput.setValue('worker-142');
    await flushPromises();

    const filteredRows = wrapper.findAll('[role="grid"] [role="row"]');
    expect(filteredRows).toHaveLength(1);
    expect(filteredRows[0]!.text()).toContain('worker-142');

    // Pressing Enter on focused row opens ContainerDetail route
    await filteredRows[0]!.trigger('keydown', { key: 'Enter' });
    await flushPromises();
    expect(router.currentRoute.value.path).toContain('/containers/srv-1/ctr-0142');

    wrapper.unmount();
  });

  it('renders ServerDisconnectedState across operational views for disconnected hosts and suppresses empty-state overlap on error', async () => {
    setActivePinia(createPinia());
    const mock = createMockIpcAdapter();
    const connectSpy = vi.spyOn(mock, 'serverConnect');
    setIpcClient(mock);

    const router = createAppRouter(true);
    await router.push('/containers');
    await router.isReady();

    const serverStore = useServerStore();
    const connectionStore = useConnectionStore();

    // Load mock servers and select disconnected edge-node-03
    const containersWrapper = mount(ContainersView, { global: { plugins: [router] } });
    await flushPromises();
    serverStore.selectServer('srv-edge-03');
    await flushPromises();

    expect(containersWrapper.text()).toContain('edge-node-03 is disconnected');
    expect(containersWrapper.text()).not.toContain('AGENT_UNAVAILABLE');
    expect(containersWrapper.text()).not.toContain('No containers');

    // Disconnected state on Monitoring, Logs, Terminal
    const monitoringWrapper = mount(MonitoringView, { global: { plugins: [router] } });
    await flushPromises();
    expect(monitoringWrapper.text()).toContain('edge-node-03 is disconnected');

    const logsWrapper = mount(LogsView, { global: { plugins: [router] } });
    await flushPromises();
    expect(logsWrapper.text()).toContain('edge-node-03 is disconnected');

    const terminalWrapper = mount(TerminalView, { global: { plugins: [router] } });
    await flushPromises();
    expect(terminalWrapper.text()).toContain('edge-node-03 is disconnected');

    // Clicking Connect connects the host cleanly
    const connectBtn = containersWrapper
      .findAll('button')
      .find((b) => b.text().includes('Connect to edge-node-03'));
    expect(connectBtn).toBeDefined();
    await connectBtn!.trigger('click');
    await flushPromises();
    expect(connectSpy).toHaveBeenCalledWith('srv-edge-03');
    expect(connectionStore.isConnected('srv-edge-03')).toBe(true);

    // On connected host with containerList error, ErrorBanner appears WITHOUT simultaneous "No containers" empty state
    mock.containerList = async () => {
      throw new IpcClientError({
        code: 'DOCKER_UNAVAILABLE',
        message: 'Docker socket unavailable',
        retryable: true,
      });
    };
    serverStore.selectServer('srv-prod-eu-1');
    await flushPromises();
    expect(containersWrapper.text()).toContain('DOCKER_UNAVAILABLE');
    expect(containersWrapper.text()).not.toContain('No containers');

    // TerminalView and LogsView show ErrorBanner when containerList fails
    const logsErrWrapper = mount(LogsView, { global: { plugins: [router] } });
    await flushPromises();
    expect(logsErrWrapper.text()).toContain('DOCKER_UNAVAILABLE');

    const termErrWrapper = mount(TerminalView, { global: { plugins: [router] } });
    await flushPromises();
    expect(termErrWrapper.text()).toContain('DOCKER_UNAVAILABLE');

    // TerminalView shows link to /containers when no running containers exist
    mock.containerList = async () => [];
    const termEmptyWrapper = mount(TerminalView, { global: { plugins: [router] } });
    await flushPromises();
    expect(termEmptyWrapper.text()).toContain('No running containers');
    expect(termEmptyWrapper.text()).toContain('Open Containers');

    // Switching servers on LogsView clears previous containerId before logsStart runs
    const logsMock = createMockIpcAdapter();
    const logsStartSpy = vi.spyOn(logsMock, 'logsStart');
    setIpcClient(logsMock);
    serverStore.selectServer('srv-prod-eu-1');
    const logsSwitchWrapper = mount(LogsView, { global: { plugins: [router] } });
    await flushPromises();
    logsStartSpy.mockClear();

    serverStore.selectServer('srv-core-mtls');
    await flushPromises();
    const crossServerCalls = logsStartSpy.mock.calls.filter(
      ([req]) =>
        req.serverId === 'srv-core-mtls' &&
        req.containerId === 'a1f92c84d110e8a2c3d4e5f6a7b8c9d0e1f2a3b4c5d6e7f8a9b0c1d2e3f4a5b6',
    );
    expect(crossServerCalls).toHaveLength(0);

    logsSwitchWrapper.unmount();
    containersWrapper.unmount();
    monitoringWrapper.unmount();
    logsWrapper.unmount();
    terminalWrapper.unmount();
    logsErrWrapper.unmount();
    termErrWrapper.unmount();
    termEmptyWrapper.unmount();
  });

  it('renders ContainerRow triage badges, Exited (137) disclosure, port scope prefixes, and no-limit memory indicator', async () => {
    const oomRow = mount(ContainerRow, {
      attachTo: document.body,
      props: {
        container: {
          id: 'ctr-oom-123456',
          name: 'memory-hog',
          image: 'worker:latest',
          state: 'exited',
          status: 'Exited (137) 4 minutes ago',
          cpuPercent: 0,
          memoryUsedBytes: 0,
          memoryLimitBytes: 0,
          ports: [
            { privatePort: 8080, publicPort: 8080, protocol: 'tcp', ip: '127.0.0.1' },
            { privatePort: 80, publicPort: 80, protocol: 'tcp', ip: '0.0.0.0' },
          ],
          createdAt: '2026-11-20T00:00:00Z',
        },
        selected: false,
        focused: true,
      },
    });

    expect(oomRow.text()).toContain('Exited (137)');
    expect(oomRow.find('button[aria-label="About exit code 137"]').exists()).toBe(true);
    expect(oomRow.text()).toContain('local:8080');
    expect(oomRow.text()).toContain('+1');
    expect(oomRow.text()).toContain('no limit');
    expect(oomRow.html()).not.toContain('border-dashed');

    // Focusing/hovering the multi-port button reveals all port bindings in a Reka Tooltip; clicking opens Popover
    const portsBtn = oomRow.find('button[aria-label^="All port bindings:"]');
    expect(portsBtn.exists()).toBe(true);
    await portsBtn.trigger('focus');
    await flushPromises();
    const tooltipText = document.body.querySelector('[role="tooltip"]')?.textContent ?? '';
    expect(tooltipText).toContain('local:8080');
    expect(tooltipText).toContain('*:80');
    await portsBtn.trigger('blur');
    await portsBtn.trigger('click');
    await flushPromises();
    expect(document.body.textContent).toContain('Port bindings (2)');

    oomRow.unmount();

    const healthyRow = mount(ContainerRow, {
      props: {
        container: {
          id: 'ctr-ok-123456',
          name: 'api-public',
          image: 'api:1.0',
          state: 'running',
          status: 'Up 3 days (healthy)',
          cpuPercent: 240,
          memoryUsedBytes: 128 * 1024 * 1024,
          memoryLimitBytes: 512 * 1024 * 1024,
          ports: [{ privatePort: 80, publicPort: 80, protocol: 'tcp', ip: '0.0.0.0' }],
          createdAt: '2026-11-20T00:00:00Z',
        },
        selected: false,
        focused: false,
      },
    });

    expect(healthyRow.text()).toContain('healthy');
    expect(healthyRow.text()).toContain('*:80');
    expect(healthyRow.text()).toContain('240.0%');
    expect(healthyRow.html()).not.toContain('bg-danger');
    healthyRow.unmount();
  });

  it('groups Compose stack services under collapsible stack rows, supports keyboard collapse/expand, stack selection, and Flat toggle', async () => {
    setActivePinia(createPinia());
    const mock = createMockIpcAdapter();
    const actionSpy = vi.spyOn(mock, 'containerAction');
    setIpcClient(mock);

    const router = createAppRouter(true);
    await router.push('/containers');
    await router.isReady();

    const wrapper = mount(ContainersView, {
      global: { plugins: [router] },
      attachTo: document.body,
    });
    await flushPromises();

    // srv-prod-eu-1 has stack acme-prod (3 services: api-gateway, postgres-primary, billing-worker) + standalone traefik-ingress
    expect(wrapper.text()).toContain('acme-prod');
    expect(wrapper.text()).toContain('3 services');
    expect(wrapper.text()).toContain('2/3 running');
    expect(wrapper.text()).toContain('traefik-ingress');
    expect(wrapper.text()).toContain('api-gateway');

    // Selecting one child puts stack checkbox into indeterminate state
    const apiCheckbox = wrapper.find('button[aria-label="Select api-gateway"]');
    await apiCheckbox.trigger('click');
    await flushPromises();
    const stackCheckbox = wrapper.find('button[aria-label="Select stack acme-prod"]');
    expect(stackCheckbox.attributes('aria-checked')).toBe('mixed');

    // Clicking stack checkbox selects all 3 services in acme-prod
    await stackCheckbox.trigger('click');
    await flushPromises();
    expect(stackCheckbox.attributes('aria-checked')).toBe('true');
    expect(wrapper.text()).toContain('Remove (3)');

    // Collapse stack via button click -> hides child services while keeping stack header and standalone traefik-ingress
    const collapseBtn = wrapper.find('button[aria-label="Collapse stack acme-prod"]');
    await collapseBtn.trigger('click');
    await flushPromises();
    expect(wrapper.text()).toContain('acme-prod');
    expect(wrapper.text()).not.toContain('api-gateway');
    expect(wrapper.text()).toContain('traefik-ingress');

    // Expand via ArrowRight keydown on stack row
    const stackRow = wrapper
      .findAll('[role="grid"] [role="row"]')
      .find((r) => r.text().includes('acme-prod'))!;
    await stackRow.trigger('keydown', { key: 'ArrowRight' });
    await flushPromises();
    expect(wrapper.text()).toContain('api-gateway');

    // Collapse again, then verify search auto-expands matching service
    await stackRow.trigger('keydown', { key: 'ArrowLeft' });
    await flushPromises();
    expect(wrapper.text()).not.toContain('postgres-primary');
    await wrapper.find('input[aria-label="Search containers"]').setValue('postgres');
    await flushPromises();
    expect(wrapper.text()).toContain('postgres-primary');
    await wrapper.find('input[aria-label="Search containers"]').setValue('');
    await flushPromises();

    // Switching to Flat hides the stack header row while showing all 4 containers
    const flatTab = wrapper.findAll('button[role="tab"]').find((t) => t.text().trim() === 'Flat')!;
    await flatTab.trigger('mousedown', { button: 0 });
    await flatTab.trigger('click');
    await flushPromises();
    expect(wrapper.text()).not.toContain('3 services');
    expect(wrapper.text()).toContain('api-gateway');
    expect(wrapper.text()).toContain('traefik-ingress');

    // Switch back to Grouped and run Stop Stack from stack actions menu
    const groupedTab = wrapper
      .findAll('button[role="tab"]')
      .find((t) => t.text().trim() === 'Grouped')!;
    await groupedTab.trigger('mousedown', { button: 0 });
    await groupedTab.trigger('click');
    await flushPromises();

    const stackMenuTrigger = wrapper.find('button[aria-label="Actions for stack acme-prod"]');
    await stackMenuTrigger.trigger('pointerdown', { button: 0, ctrlKey: false });
    await stackMenuTrigger.trigger('click');
    await flushPromises();
    const stopStackItem = Array.from(document.body.querySelectorAll('[role="menuitem"]')).find(
      (el) => el.textContent?.includes('Stop Stack'),
    ) as HTMLElement | undefined;
    expect(stopStackItem).toBeDefined();
    stopStackItem!.click();
    await flushPromises();

    // Stop Stack stopped the 2 running containers in acme-prod (api-gateway + postgres-primary)
    expect(actionSpy).toHaveBeenCalledTimes(2);
    expect(wrapper.text()).toContain('stopped');

    wrapper.unmount();
  });

  it('streams live container CPU and memory stats onto running rows when containerList returns zeros', async () => {
    setActivePinia(createPinia());
    const mock = createMockIpcAdapter();
    mock.containerList = async () => [
      {
        id: 'ctr-live-1',
        name: 'admin',
        image: 'ghcr.io/acme/admin:1.0',
        state: 'running',
        status: 'Up 2 hours',
        cpuPercent: 0,
        memoryUsedBytes: 0,
        memoryLimitBytes: 0,
        ports: [],
        createdAt: '2026-11-27T00:00:00Z',
      },
      {
        id: 'ctr-stopped-1',
        name: 'worker-idle',
        image: 'ghcr.io/acme/worker:1.0',
        state: 'exited',
        status: 'Exited (0)',
        cpuPercent: 0,
        memoryUsedBytes: 0,
        memoryLimitBytes: 0,
        ports: [],
        createdAt: '2026-11-27T00:00:00Z',
      },
    ];
    const statsSpy = vi.fn(
      async (_serverId: string, ids: string[], channel: { emit: (frame: unknown) => void }) => {
        expect(ids).toEqual(['ctr-live-1']);
        channel.emit({
          containerId: 'ctr-live-1',
          timestamp: '2026-11-27T15:20:00Z',
          cpuPercent: 14.3,
          memoryUsedBytes: 256 * 1024 * 1024,
          memoryLimitBytes: 1024 * 1024 * 1024,
          networkRxBytesPerSec: 1024,
          networkTxBytesPerSec: 512,
          blockReadBytesPerSec: 0,
          blockWriteBytesPerSec: 0,
        });
        return 'stats-session-1';
      },
    );
    mock.containerStatsStart = statsSpy as typeof mock.containerStatsStart;
    setIpcClient(mock);

    const router = createAppRouter(true);
    await router.push('/containers');
    await router.isReady();

    const wrapper = mount(ContainersView, {
      global: { plugins: [router] },
      attachTo: document.body,
    });
    await flushPromises();

    expect(statsSpy).toHaveBeenCalledTimes(1);
    expect(wrapper.text()).toContain('14.3%');
    expect(wrapper.text()).toContain('256.0 MiB');

    const gridEl = wrapper.find('[role="grid"][aria-label="Containers"]');
    expect(gridEl.exists()).toBe(true);
    expect(gridEl.classes()).not.toContain('max-h-160');
    expect(gridEl.classes()).toContain('min-h-0');

    const headerRow = wrapper.find('[role="row"]');
    expect(headerRow.attributes('class')).toContain('68px');

    wrapper.unmount();
  });
});
