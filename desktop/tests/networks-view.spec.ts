import { createPinia, setActivePinia } from 'pinia';
import { flushPromises, mount } from '@vue/test-utils';
import { describe, expect, it, vi } from 'vitest';
import ContainerInspectTab from '@/components/containers/ContainerInspectTab.vue';
import NetworksView from '@/features/networks/NetworksView.vue';
import { createAppRouter } from '@/router';
import { IpcClientError, setIpcClient } from '@/services/tauri/client';
import { createMockIpcAdapter } from '@/services/tauri/mockAdapter';
import { useServerStore } from '@/stores/server';

describe('NetworksView', () => {
  it('renders disconnected state for edge-node-03', async () => {
    setActivePinia(createPinia());
    setIpcClient(createMockIpcAdapter());

    const router = createAppRouter(true);
    await router.push('/networks');
    await router.isReady();

    const wrapper = mount(NetworksView, {
      global: { plugins: [router] },
      attachTo: document.body,
    });
    await flushPromises();

    const serverStore = useServerStore();
    serverStore.selectServer('srv-edge-03');
    await flushPromises();

    expect(wrapper.text()).toContain('edge-node-03 is disconnected');
    expect(wrapper.text()).toContain('Connect to edge-node-03');
    wrapper.unmount();
  });

  it('locks built-in System networks, creates custom networks, deep-links from ContainerInspectTab, and manages container attach/detach', async () => {
    setActivePinia(createPinia());
    const mock = createMockIpcAdapter();
    const createSpy = vi.spyOn(mock, 'networkCreate');
    const connectSpy = vi.spyOn(mock, 'networkConnect');
    const disconnectSpy = vi.spyOn(mock, 'networkDisconnect');
    const removeSpy = vi.spyOn(mock, 'networkRemove');
    setIpcClient(mock);

    const router = createAppRouter(true);
    await router.push('/containers/srv-prod-eu-1/b2e83d95e221?tab=inspect');
    await router.isReady();

    const details = await mock.containerInspect('srv-prod-eu-1', 'b2e83d95e221');
    const inspectWrapper = mount(ContainerInspectTab, {
      props: { details },
      global: { plugins: [router] },
    });

    const netLink = inspectWrapper.find('button[aria-label="Open network dockview-backend"]');
    expect(netLink.exists()).toBe(true);
    await netLink.trigger('click');
    await flushPromises();
    expect(router.currentRoute.value.path).toBe('/networks');
    expect(router.currentRoute.value.query.q).toBe('dockview-backend');
    inspectWrapper.unmount();

    const wrapper = mount(NetworksView, {
      global: { plugins: [router] },
      attachTo: document.body,
    });
    await flushPromises();

    // Deep-link ?q= filters down to dockview-backend
    expect(wrapper.findAll('tbody tr')).toHaveLength(1);
    expect(wrapper.text()).toContain('dockview-backend');

    // Clear search to view all 5 networks (3 system + 2 custom)
    await wrapper.find('input[aria-label="Search networks"]').setValue('');
    await flushPromises();
    expect(wrapper.findAll('tbody tr')).toHaveLength(5);

    // Table structure check
    const region = wrapper.find('[role="region"][aria-label="Docker networks"]');
    expect(region.attributes('tabindex')).toBe('0');
    expect(region.find('table').classes()).toContain('table-fixed');
    expect(region.findAll('colgroup col')).toHaveLength(5);

    // Built-in System networks cannot be removed
    const removeBridgeBtn = wrapper.find(
      'button[aria-label="Built-in network bridge cannot be removed"]',
    );
    expect(removeBridgeBtn.exists()).toBe(true);
    expect((removeBridgeBtn.element as HTMLButtonElement).disabled).toBe(true);

    // Create custom internal bridge network
    const createBtn = wrapper.findAll('button').find((b) => b.text().includes('Create Network'));
    await createBtn!.trigger('click');
    await flushPromises();

    const nameInput = document.body.querySelector('#network-name-input') as HTMLInputElement;
    nameInput.value = 'edge-mesh';
    nameInput.dispatchEvent(new Event('input', { bubbles: true }));

    const subnetInput = document.body.querySelector('#network-subnet-input') as HTMLInputElement;
    subnetInput.value = '172.30.0.0/16';
    subnetInput.dispatchEvent(new Event('input', { bubbles: true }));

    const internalCheckbox = document.body.querySelector(
      '#network-internal-checkbox',
    ) as HTMLButtonElement;
    internalCheckbox.click();
    await flushPromises();

    const createForm = document.body.querySelector('#create-network-form') as HTMLFormElement;
    createForm.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    await flushPromises();

    expect(createSpy).toHaveBeenCalledWith('srv-prod-eu-1', {
      name: 'edge-mesh',
      driver: 'bridge',
      subnet: '172.30.0.0/16',
      gateway: undefined,
      internal: true,
    });
    expect(wrapper.text()).toContain('edge-mesh');
    expect(wrapper.text()).toContain('172.30.0.0/16 / 172.30.0.1');

    // Inspect edge-mesh -> attach first available container, then disconnect it
    const inspectNetBtn = wrapper.find('button[aria-label="Inspect and manage network edge-mesh"]');
    await inspectNetBtn.trigger('click');
    await flushPromises();

    const connectNetBtn = Array.from(document.body.querySelectorAll('button')).find(
      (b) => b.textContent?.trim() === 'Connect',
    ) as HTMLButtonElement | undefined;
    expect(connectNetBtn).toBeDefined();
    expect(connectNetBtn!.disabled).toBe(false);
    connectNetBtn!.click();
    await flushPromises();

    expect(connectSpy).toHaveBeenCalledTimes(1);
    expect(document.body.textContent).toContain('Connected Containers (1)');
    expect(document.body.textContent).toContain('traefik-ingress');

    // Disconnect traefik-ingress
    const disconnectBtn = document.body.querySelector(
      'button[aria-label="Disconnect traefik-ingress"]',
    ) as HTMLButtonElement | null;
    expect(disconnectBtn).not.toBeNull();
    disconnectBtn!.click();
    await flushPromises();

    expect(disconnectSpy).toHaveBeenCalledTimes(1);
    expect(document.body.textContent).toContain('Connected Containers (0)');

    // Close inspect dialog
    const closeBtn = Array.from(document.body.querySelectorAll('button')).find(
      (b) => b.textContent?.trim() === 'Close',
    ) as HTMLButtonElement;
    closeBtn.click();
    await flushPromises();

    // Remove empty custom network edge-mesh
    const removeMeshBtn = wrapper.find('button[aria-label="Remove network edge-mesh"]');
    await removeMeshBtn.trigger('click');
    await flushPromises();

    const confirmRemoveBtn = Array.from(document.body.querySelectorAll('button')).find(
      (b) => b.textContent?.trim() === 'Remove Network',
    ) as HTMLButtonElement;
    confirmRemoveBtn.click();
    await flushPromises();

    expect(removeSpy).toHaveBeenCalledTimes(1);
    expect(wrapper.find('tbody').text()).not.toContain('edge-mesh');

    // Removing a network with active containers disables confirmation and warns
    await wrapper.find('button[aria-label="Remove network dockview-backend"]').trigger('click');
    await flushPromises();
    expect(document.body.textContent).toContain('Active endpoints attached');
    expect(document.body.textContent).toContain('traefik-ingress');
    const blockedRemoveBtn = Array.from(document.body.querySelectorAll('button')).find(
      (b) => b.textContent?.trim() === 'Remove Network',
    ) as HTMLButtonElement;
    expect(blockedRemoveBtn.disabled).toBe(true);
    const cancelRemoveBtn = Array.from(document.body.querySelectorAll('button')).find(
      (b) => b.textContent?.trim() === 'Cancel',
    ) as HTMLButtonElement;
    cancelRemoveBtn.click();
    await flushPromises();

    wrapper.unmount();
  });

  it('shows ErrorBanner without empty-state overlap when networkList fails', async () => {
    setActivePinia(createPinia());
    const mock = createMockIpcAdapter();
    mock.networkList = async () => {
      throw new IpcClientError({
        code: 'DOCKER_UNAVAILABLE',
        message: 'Docker socket unavailable',
        retryable: true,
      });
    };
    setIpcClient(mock);

    const router = createAppRouter(true);
    await router.push('/networks');
    await router.isReady();

    const wrapper = mount(NetworksView, { global: { plugins: [router] } });
    await flushPromises();
    expect(wrapper.text()).toContain('DOCKER_UNAVAILABLE');
    expect(wrapper.text()).not.toContain('No networks');
    wrapper.unmount();
  });
});
