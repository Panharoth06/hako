import { createPinia, setActivePinia } from 'pinia';
import { flushPromises, mount } from '@vue/test-utils';
import { describe, expect, it, vi } from 'vitest';
import { useImages } from '@/composables/useImages';
import ImagesView from '@/features/images/ImagesView.vue';
import { createAppRouter } from '@/router';
import { IpcClientError, setIpcClient } from '@/services/tauri/client';
import { createMockIpcAdapter } from '@/services/tauri/mockAdapter';
import { useConnectionStore } from '@/stores/connection';
import { useServerStore } from '@/stores/server';

describe('ImagesView', () => {
  it('renders disconnected state for edge-node-03 and connects on click', async () => {
    setActivePinia(createPinia());
    const mock = createMockIpcAdapter();
    const connectSpy = vi.spyOn(mock, 'serverConnect');
    setIpcClient(mock);

    const router = createAppRouter(true);
    await router.push('/images');
    await router.isReady();

    const wrapper = mount(ImagesView, {
      global: { plugins: [router] },
      attachTo: document.body,
    });
    await flushPromises();

    const serverStore = useServerStore();
    const connectionStore = useConnectionStore();
    serverStore.selectServer('srv-edge-03');
    await flushPromises();

    expect(wrapper.text()).toContain('edge-node-03 is disconnected');
    expect(wrapper.text()).not.toContain('AGENT_UNAVAILABLE');

    const connectBtn = wrapper
      .findAll('button')
      .find((b) => b.text().includes('Connect to edge-node-03'));
    expect(connectBtn).toBeDefined();
    await connectBtn!.trigger('click');
    await flushPromises();

    expect(connectSpy).toHaveBeenCalledWith('srv-edge-03');
    expect(connectionStore.isConnected('srv-edge-03')).toBe(true);
    expect(wrapper.text()).toContain('nginx:1.27-alpine');

    wrapper.unmount();
  });

  it('filters by All/In Use/Unused, streams PullImageDialog progress, and prunes images with dynamic preview', async () => {
    setActivePinia(createPinia());
    const mock = createMockIpcAdapter();
    const pruneSpy = vi.spyOn(mock, 'imagePrune');
    setIpcClient(mock);

    const router = createAppRouter(true);
    await router.push('/images');
    await router.isReady();

    const wrapper = mount(ImagesView, {
      global: { plugins: [router] },
      attachTo: document.body,
    });
    await flushPromises();

    // Table structure matches accessibility & layout contract
    const region = wrapper.find('[role="region"][aria-label="Docker images"]');
    expect(region.exists()).toBe(true);
    expect(region.attributes('tabindex')).toBe('0');
    const table = region.find('table');
    expect(table.classes()).toContain('table-fixed');
    expect(table.findAll('colgroup col')).toHaveLength(6);

    // Initially 7 images on srv-prod-eu-1 (4 in use, 3 unused, 1 dangling)
    expect(wrapper.text()).toContain('All (7)');
    expect(wrapper.text()).toContain('In Use (4)');
    expect(wrapper.text()).toContain('Unused (3)');
    expect(wrapper.text()).toContain('dangling');

    // Filter to Unused
    const unusedTab = wrapper.findAll('[role="tab"]').find((t) => t.text().includes('Unused'));
    await unusedTab!.trigger('mousedown', { button: 0 });
    await unusedTab!.trigger('click');
    await flushPromises();
    expect(wrapper.findAll('tbody tr')).toHaveLength(3);
    expect(wrapper.text()).not.toContain('traefik:v3.2');

    // Filter to In Use
    const inUseTab = wrapper.findAll('[role="tab"]').find((t) => t.text().includes('In Use'));
    await inUseTab!.trigger('mousedown', { button: 0 });
    await inUseTab!.trigger('click');
    await flushPromises();
    expect(wrapper.findAll('tbody tr')).toHaveLength(4);
    expect(wrapper.text()).toContain('traefik:v3.2');

    // Back to All
    const allTab = wrapper.findAll('[role="tab"]').find((t) => t.text().includes('All'));
    await allTab!.trigger('mousedown', { button: 0 });
    await allTab!.trigger('click');
    await flushPromises();

    // Open PullImageDialog and stream redis:7-alpine pull
    const pullBtn = wrapper.findAll('button').find((b) => b.text().includes('Pull Image'));
    await pullBtn!.trigger('click');
    await flushPromises();

    const pullInput = document.body.querySelector('#pull-image-ref') as HTMLInputElement | null;
    expect(pullInput).not.toBeNull();
    pullInput!.value = 'redis:7-alpine';
    pullInput!.dispatchEvent(new Event('input', { bubbles: true }));
    await flushPromises();

    const pullForm = document.body.querySelector('#pull-image-form') as HTMLFormElement;
    pullForm.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    await flushPromises();

    // Native <progress class="dv-progress"> renders during streaming
    const progressEl = document.body.querySelector('progress.dv-progress');
    expect(progressEl).not.toBeNull();

    // Wait for mock streaming steps to complete
    await new Promise((resolve) => setTimeout(resolve, 120));
    await flushPromises();

    expect(wrapper.text()).toContain('redis:7-alpine');
    expect(wrapper.text()).toContain('All (8)');

    // Open PruneImagesDialog: default dangling-only shows 1 image / 186.0 MiB
    const pruneBtn = wrapper.findAll('button').find((b) => b.text().trim() === 'Prune');
    await pruneBtn!.trigger('click');
    await flushPromises();

    expect(document.body.textContent).toContain('186.0 MiB');
    expect(document.body.textContent).toContain('Prune (1)');

    // Toggle "Include all unused images, not only dangling" -> recalculates to 4 unused images (including newly pulled redis:7-alpine)
    const includeAllCheckbox = document.body.querySelector(
      '#prune-all-unused-checkbox',
    ) as HTMLButtonElement | null;
    expect(includeAllCheckbox).not.toBeNull();
    includeAllCheckbox!.click();
    await flushPromises();

    expect(document.body.textContent).toContain('Prune (4)');

    const confirmPruneBtn = Array.from(document.body.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Prune (4)'),
    );
    expect(confirmPruneBtn).toBeDefined();
    confirmPruneBtn!.click();
    await flushPromises();

    expect(pruneSpy).toHaveBeenCalledWith('srv-prod-eu-1', true);
    expect(wrapper.text()).toContain('All (4)');

    wrapper.unmount();
  });

  it('shows ErrorBanner without empty-state overlap when imageList fails', async () => {
    setActivePinia(createPinia());
    const mock = createMockIpcAdapter();
    mock.imageList = async () => {
      throw new IpcClientError({
        code: 'DOCKER_UNAVAILABLE',
        message: 'Docker socket unavailable',
        retryable: true,
      });
    };
    setIpcClient(mock);

    const router = createAppRouter(true);
    await router.push('/images');
    await router.isReady();

    const wrapper = mount(ImagesView, { global: { plugins: [router] } });
    await flushPromises();

    expect(wrapper.text()).toContain('DOCKER_UNAVAILABLE');
    expect(wrapper.text()).not.toContain('No images');
    wrapper.unmount();
  });

  it('supports TagImageDialog, ImageInspectDialog, and RemoveImageDialog force-remove conflict recovery', async () => {
    setActivePinia(createPinia());
    const mock = createMockIpcAdapter();
    const tagSpy = vi.spyOn(mock, 'imageTag');
    const removeSpy = vi.spyOn(mock, 'imageRemove');
    setIpcClient(mock);

    const router = createAppRouter(true);
    await router.push('/images');
    await router.isReady();

    const wrapper = mount(ImagesView, {
      global: { plugins: [router] },
      attachTo: document.body,
    });
    await flushPromises();

    // Tag busybox:1.36 -> acme/busybox:v2
    await wrapper.find('button[aria-label="Tag image busybox:1.36"]').trigger('click');
    await flushPromises();

    const repoInput = document.body.querySelector('#tag-image-repo') as HTMLInputElement;
    const tagInput = document.body.querySelector('#tag-image-tag') as HTMLInputElement;
    repoInput.value = 'acme/busybox';
    repoInput.dispatchEvent(new Event('input', { bubbles: true }));
    tagInput.value = 'v2';
    tagInput.dispatchEvent(new Event('input', { bubbles: true }));
    await flushPromises();

    const tagForm = document.body.querySelector('#tag-image-form') as HTMLFormElement;
    tagForm.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    await flushPromises();

    expect(tagSpy).toHaveBeenCalledWith(
      'srv-prod-eu-1',
      expect.stringContaining('sha256:'),
      'acme/busybox',
      'v2',
    );
    expect(wrapper.text()).toContain('acme/busybox:v2');

    // Inspect traefik:v3.2
    await wrapper.find('button[aria-label="Inspect image traefik:v3.2"]').trigger('click');
    await flushPromises();
    expect(document.body.textContent).toContain('Image Details');
    expect(document.body.textContent).toContain('org.opencontainers.image.title=Traefik');
    const closeInspectBtn = Array.from(document.body.querySelectorAll('button')).find(
      (b) => b.textContent?.trim() === 'Close',
    ) as HTMLButtonElement;
    closeInspectBtn.click();
    await flushPromises();

    // Remove in-use image traefik:v3.2: first without force -> shows conflict error, then with force -> succeeds
    await wrapper.find('button[aria-label="Remove image traefik:v3.2"]').trigger('click');
    await flushPromises();
    expect(document.body.textContent).toContain('traefik-ingress');

    const confirmRemoveBtn = () =>
      Array.from(document.body.querySelectorAll('button')).find(
        (b) => b.textContent?.trim() === 'Remove',
      ) as HTMLButtonElement;
    confirmRemoveBtn().click();
    await flushPromises();

    expect(removeSpy).toHaveBeenCalledWith('srv-prod-eu-1', expect.any(String), false);
    expect(document.body.textContent).toContain('Enable force remove to untag');

    const forceCheckbox = document.body.querySelector(
      '#force-remove-image-checkbox',
    ) as HTMLButtonElement;
    forceCheckbox.click();
    await flushPromises();
    confirmRemoveBtn().click();
    await flushPromises();

    expect(removeSpy).toHaveBeenCalledWith('srv-prod-eu-1', expect.any(String), true);
    expect(wrapper.find('tbody').text()).not.toContain('traefik:v3.2');

    wrapper.unmount();
  });

  it('settles startPull on cancelPull and renders deterministic error progress on pull failure', async () => {
    setActivePinia(createPinia());
    const mock = createMockIpcAdapter();
    const cancelSpy = vi.spyOn(mock, 'imagePullCancel');
    mock.imagePull = async (_serverId, _ref, channel) => {
      channel.emit({ status: 'Pulling from registry', id: 'bad/image:latest', done: false });
      return 'pull-pending';
    };
    setIpcClient(mock);

    const { startPull, cancelPull, pullState } = useImages(() => 'srv-prod-eu-1');
    const pullPromise = startPull('bad/image:latest');
    expect(pullState.value.active).toBe(true);
    await flushPromises();

    cancelPull();
    const ok = await pullPromise;
    expect(ok).toBe(false);
    expect(pullState.value.active).toBe(false);
    expect(pullState.value.status).toBe('Pull cancelled');
    expect(cancelSpy).toHaveBeenCalledWith('pull-pending');

    // Early cancel before imagePull resolves still cancels the backend session once returned
    let resolvePendingPull!: (sessionId: string) => void;
    mock.imagePull = () =>
      new Promise<string>((resolve) => {
        resolvePendingPull = resolve;
      });
    const earlyPromise = startPull('slow/repo:latest');
    cancelPull();
    resolvePendingPull('pull-early');
    await flushPromises();
    expect(await earlyPromise).toBe(false);
    expect(cancelSpy).toHaveBeenCalledWith('pull-early');

    // Error frame before byte totals keeps <progress> determinate at 0 instead of stuck indeterminate
    mock.imagePull = async (serverId, _ref, channel) => {
      channel.emit({
        status: 'Registry error',
        done: false,
        error: {
          code: 'OPERATION_FAILED',
          message: 'manifest unknown',
          serverId,
          retryable: false,
        },
      });
      return 'pull-err';
    };

    const router = createAppRouter(true);
    await router.push('/images');
    await router.isReady();
    const wrapper = mount(ImagesView, {
      global: { plugins: [router] },
      attachTo: document.body,
    });
    await flushPromises();

    const pullBtn = wrapper.findAll('button').find((b) => b.text().includes('Pull Image'));
    await pullBtn!.trigger('click');
    await flushPromises();

    const pullInput = document.body.querySelector('#pull-image-ref') as HTMLInputElement;
    pullInput.value = 'missing/repo:nope';
    pullInput.dispatchEvent(new Event('input', { bubbles: true }));
    await flushPromises();

    const pullForm = document.body.querySelector('#pull-image-form') as HTMLFormElement;
    pullForm.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    await flushPromises();

    expect(document.body.textContent).toContain('manifest unknown');
    const progressEl = document.body.querySelector(
      'progress.dv-progress',
    ) as HTMLProgressElement | null;
    expect(progressEl).not.toBeNull();
    expect(progressEl!.getAttribute('value')).toBe('0');

    wrapper.unmount();
  });

  it('shows cached images immediately on revisit while refreshing silently in background', async () => {
    setActivePinia(createPinia());
    const mock = createMockIpcAdapter();
    let resolveSecondFetch!: (list: Awaited<ReturnType<typeof mock.imageList>>) => void;
    const origImageList = mock.imageList.bind(mock);
    let calls = 0;
    mock.imageList = vi.fn(async (serverId) => {
      calls += 1;
      if (calls === 1) {
        return origImageList(serverId);
      }
      return new Promise((resolve) => {
        resolveSecondFetch = resolve;
      });
    });
    setIpcClient(mock);

    const router = createAppRouter(true);
    await router.push('/images');
    await router.isReady();

    const firstMount = mount(ImagesView, { global: { plugins: [router] } });
    await flushPromises();
    expect(firstMount.text()).toContain('All (7)');
    firstMount.unmount();

    // Revisit Images while second RPC is still pending: cached rows appear immediately with zero skeleton
    const secondMount = mount(ImagesView, { global: { plugins: [router] } });
    await flushPromises();
    expect(secondMount.text()).toContain('All (7)');
    expect(secondMount.text()).toContain('traefik:v3.2');
    const refreshBtn = secondMount.findAll('button').find((b) => b.text().trim() === 'Refresh');
    expect(refreshBtn?.attributes('disabled')).toBeDefined();

    // Background refresh completes and updates cleanly
    const updated = await origImageList('srv-prod-eu-1');
    resolveSecondFetch(updated.slice(0, 5));
    await flushPromises();
    expect(secondMount.text()).toContain('All (5)');
    expect(refreshBtn?.attributes('disabled')).toBeUndefined();
    secondMount.unmount();
  });
});
