import { createPinia, setActivePinia } from 'pinia';
import { flushPromises, mount } from '@vue/test-utils';
import { describe, expect, it, vi } from 'vitest';
import ContainerInspectTab from '@/components/containers/ContainerInspectTab.vue';
import VolumesView from '@/features/volumes/VolumesView.vue';
import { createAppRouter } from '@/router';
import { IpcClientError, setIpcClient } from '@/services/tauri/client';
import { createMockIpcAdapter } from '@/services/tauri/mockAdapter';
import { useServerStore } from '@/stores/server';

describe('VolumesView', () => {
  it('renders disconnected state for edge-node-03', async () => {
    setActivePinia(createPinia());
    setIpcClient(createMockIpcAdapter());

    const router = createAppRouter(true);
    await router.push('/volumes');
    await router.isReady();

    const wrapper = mount(VolumesView, {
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

  it('supports ?q= deep-link filtering from ContainerInspectTab, creates volumes, and enforces exact-name & attached-container safety guards', async () => {
    setActivePinia(createPinia());
    const mock = createMockIpcAdapter();
    const createSpy = vi.spyOn(mock, 'volumeCreate');
    const removeSpy = vi.spyOn(mock, 'volumeRemove');
    const pruneSpy = vi.spyOn(mock, 'volumePrune');
    setIpcClient(mock);

    const router = createAppRouter(true);
    await router.push('/containers/srv-prod-eu-1/b2e83d95e221?tab=inspect');
    await router.isReady();

    const details = await mock.containerInspect('srv-prod-eu-1', 'b2e83d95e221');
    const inspectWrapper = mount(ContainerInspectTab, {
      props: { details },
      global: { plugins: [router] },
    });

    const volLink = inspectWrapper.find('button[aria-label="Open volume api-gateway-data"]');
    expect(volLink.exists()).toBe(true);
    await volLink.trigger('click');
    await flushPromises();
    expect(router.currentRoute.value.path).toBe('/volumes');
    expect(router.currentRoute.value.query.q).toBe('api-gateway-data');
    inspectWrapper.unmount();

    const wrapper = mount(VolumesView, {
      global: { plugins: [router] },
      attachTo: document.body,
    });
    await flushPromises();

    // Deep-link ?q= filters down to api-gateway-data
    expect(wrapper.findAll('tbody tr')).toHaveLength(1);
    expect(wrapper.text()).toContain('api-gateway-data');

    // Clear search to view all 5 volumes
    const searchInput = wrapper.find('input[aria-label="Search volumes"]');
    await searchInput.setValue('');
    await flushPromises();
    expect(wrapper.findAll('tbody tr')).toHaveLength(5);

    // Table contract
    const region = wrapper.find('[role="region"][aria-label="Docker volumes"]');
    expect(region.attributes('tabindex')).toBe('0');
    expect(region.find('table').classes()).toContain('table-fixed');
    expect(region.findAll('colgroup col')).toHaveLength(6);

    // Create Volume via CreateVolumeDialog
    const createBtn = wrapper.findAll('button').find((b) => b.text().includes('Create Volume'));
    await createBtn!.trigger('click');
    await flushPromises();

    const volNameInput = document.body.querySelector('#volume-name-input') as HTMLInputElement;
    volNameInput.value = 'analytics-scratch';
    volNameInput.dispatchEvent(new Event('input', { bubbles: true }));
    await flushPromises();

    const createForm = document.body.querySelector('#create-volume-form') as HTMLFormElement;
    createForm.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    await flushPromises();

    expect(createSpy).toHaveBeenCalledWith('srv-prod-eu-1', {
      name: 'analytics-scratch',
      driver: 'local',
    });
    expect(wrapper.text()).toContain('analytics-scratch');

    // Attached-container guard: attempting to remove postgres-primary-data shows blocking container and disables Remove Volume
    const removeAttachedBtn = wrapper.find(
      'button[aria-label="Remove volume postgres-primary-data"]',
    );
    await removeAttachedBtn.trigger('click');
    await flushPromises();

    expect(document.body.textContent).toContain('permanent data loss');
    expect(document.body.textContent).toContain('postgres-primary');
    const confirmAttachedBtn = Array.from(document.body.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Remove Volume'),
    ) as HTMLButtonElement;
    expect(confirmAttachedBtn.disabled).toBe(true);

    // Close dialog
    const cancelBtn = Array.from(document.body.querySelectorAll('button')).find(
      (b) => b.textContent?.trim() === 'Cancel',
    ) as HTMLButtonElement;
    cancelBtn.click();
    await flushPromises();

    // Unattached volume requires typing exact volume name to enable Remove Volume
    const removeUnusedBtn = wrapper.find('button[aria-label="Remove volume analytics-scratch"]');
    await removeUnusedBtn.trigger('click');
    await flushPromises();

    const confirmInput = document.body.querySelector('#confirm-volume-name') as HTMLInputElement;
    const removeVolumeBtn = Array.from(document.body.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Remove Volume'),
    ) as HTMLButtonElement;
    expect(removeVolumeBtn.disabled).toBe(true);

    // Partial mismatch stays disabled
    confirmInput.value = 'analytics-scratc';
    confirmInput.dispatchEvent(new Event('input', { bubbles: true }));
    await flushPromises();
    expect(removeVolumeBtn.disabled).toBe(true);

    // Exact match enables deletion
    confirmInput.value = 'analytics-scratch';
    confirmInput.dispatchEvent(new Event('input', { bubbles: true }));
    await flushPromises();
    expect(removeVolumeBtn.disabled).toBe(false);

    removeVolumeBtn.click();
    await flushPromises();
    expect(removeSpy).toHaveBeenCalledWith('srv-prod-eu-1', 'analytics-scratch', false);
    expect(wrapper.find('tbody').text()).not.toContain('analytics-scratch');

    // Prune Unused Volumes previews exact unattached volume list (legacy-redis-dump)
    const pruneBtn = wrapper.findAll('button').find((b) => b.text().includes('Prune Unused'));
    await pruneBtn!.trigger('click');
    await flushPromises();

    expect(document.body.textContent).toContain('Volumes to Delete (1)');
    expect(document.body.textContent).toContain('legacy-redis-dump');
    const confirmPruneBtn = Array.from(document.body.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Prune (1)'),
    ) as HTMLButtonElement;
    confirmPruneBtn.click();
    await flushPromises();

    expect(pruneSpy).toHaveBeenCalledWith('srv-prod-eu-1');
    expect(wrapper.find('tbody').text()).not.toContain('legacy-redis-dump');

    // Inspect postgres-primary-data via VolumeInspectDialog
    await wrapper
      .find('button[aria-label="Inspect volume postgres-primary-data"]')
      .trigger('click');
    await flushPromises();
    expect(document.body.textContent).toContain('Volume Details');
    expect(document.body.textContent).toContain(
      '/var/lib/docker/volumes/postgres-primary-data/_data',
    );
    expect(document.body.textContent).toContain('com.dockview.backup=daily');
    const closeInspectBtn = Array.from(document.body.querySelectorAll('button')).find(
      (b) => b.textContent?.trim() === 'Close',
    ) as HTMLButtonElement;
    closeInspectBtn.click();
    await flushPromises();

    // Copy mountpoint uses navigator.clipboard.writeText when available
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText },
      configurable: true,
    });
    await wrapper
      .find('button[aria-label="Copy mountpoint for postgres-primary-data"]')
      .trigger('click');
    await flushPromises();
    expect(writeText).toHaveBeenCalledWith('/var/lib/docker/volumes/postgres-primary-data/_data');
    expect(wrapper.text()).toContain('Copied mountpoint for postgres-primary-data.');

    wrapper.unmount();
  });

  it('preserves exact volume name casing in RemoveVolumeDialog label and renders ErrorBanner on volumeList failure', async () => {
    setActivePinia(createPinia());
    const mock = createMockIpcAdapter();
    await mock.volumeCreate('srv-prod-eu-1', { name: 'MixedCaseVol', driver: 'local' });
    setIpcClient(mock);

    const router = createAppRouter(true);
    await router.push('/volumes');
    await router.isReady();

    const wrapper = mount(VolumesView, {
      global: { plugins: [router] },
      attachTo: document.body,
    });
    await flushPromises();

    await wrapper.find('button[aria-label="Remove volume MixedCaseVol"]').trigger('click');
    await flushPromises();
    const confirmLabel = document.body.querySelector('label[for="confirm-volume-name"]');
    expect(confirmLabel).not.toBeNull();
    const nameSpan = confirmLabel!.querySelector('span');
    expect(nameSpan?.className).toContain('normal-case');
    expect(nameSpan?.textContent).toBe('MixedCaseVol');

    const closeBtn = Array.from(document.body.querySelectorAll('button')).find(
      (b) => b.textContent?.trim() === 'Cancel',
    ) as HTMLButtonElement;
    closeBtn.click();
    await flushPromises();
    wrapper.unmount();

    mock.volumeList = async () => {
      throw new IpcClientError({
        code: 'DOCKER_UNAVAILABLE',
        message: 'Docker socket unavailable',
        retryable: true,
      });
    };
    const errWrapper = mount(VolumesView, { global: { plugins: [router] } });
    await flushPromises();
    expect(errWrapper.text()).toContain('DOCKER_UNAVAILABLE');
    expect(errWrapper.text()).not.toContain('No volumes');
    errWrapper.unmount();
  });
});
