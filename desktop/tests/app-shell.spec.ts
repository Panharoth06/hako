import { createPinia, setActivePinia } from 'pinia';
import { flushPromises, mount } from '@vue/test-utils';
import { describe, expect, it, vi } from 'vitest';
import Tooltip from '@/components/ui/Tooltip.vue';
import App from '@/App.vue';
import AppLayout from '@/layouts/AppLayout.vue';
import { createAppRouter } from '@/router';
import { setIpcClient } from '@/services/tauri/client';
import { createMockIpcAdapter } from '@/services/tauri/mockAdapter';
import { useServers } from '@/composables/useServers';
import { useConnectionStore } from '@/stores/connection';
import { useContainerStore } from '@/stores/container';
import { usePreferencesStore } from '@/stores/preferences';
import { useServerStore } from '@/stores/server';

describe('App Shell (AppLayout, AppSidebar, AppHeader)', () => {
  it('uses roving tabindex in sidebar navigation, supports sidebar collapse, server switcher, and command palette', async () => {
    setActivePinia(createPinia());
    const { loadServers } = useServers();
    await loadServers();

    const router = createAppRouter(true);
    await router.push('/');
    await router.isReady();

    const wrapper = mount(AppLayout, {
      global: {
        plugins: [router],
      },
      slots: {
        default: '<div>Page Content</div>',
      },
      attachTo: document.body,
    });

    const mainContentWrapper = wrapper.find('#main-content > div');
    expect(mainContentWrapper.classes()).toContain('w-full');
    expect(mainContentWrapper.classes()).not.toContain('max-w-screen-2xl');

    await router.push('/containers');
    await flushPromises();
    expect(wrapper.find('#main-content').classes()).toContain('overflow-hidden');
    expect(wrapper.find('#main-content > div').classes()).toContain('flex-1');

    await router.push('/');
    await flushPromises();

    const navButtons = wrapper.findAll('nav[aria-label="Primary"] button');
    expect(navButtons.length).toBe(10);

    // Only the first nav item has tabindex=0 (single Tab stop for nav list)
    expect(navButtons[0]!.attributes('tabindex')).toBe('0');
    expect(navButtons[1]!.attributes('tabindex')).toBe('-1');

    // ArrowDown moves roving tabindex and focus to Servers
    await navButtons[0]!.trigger('keydown', { key: 'ArrowDown' });
    expect(navButtons[0]!.attributes('tabindex')).toBe('-1');
    expect(navButtons[1]!.attributes('tabindex')).toBe('0');
    expect(document.activeElement).toBe(navButtons[1]!.element);

    // Roving tabindex traverses from Containers (index 2) into Resources -> Images (index 3)
    await navButtons[2]!.trigger('keydown', { key: 'ArrowDown' });
    expect(navButtons[3]!.attributes('tabindex')).toBe('0');
    expect(navButtons[3]!.text()).toContain('Images');
    expect(document.activeElement).toBe(navButtons[3]!.element);

    // End moves focus to last item (Settings, index 9)
    await navButtons[3]!.trigger('keydown', { key: 'End' });
    expect(navButtons[9]!.attributes('tabindex')).toBe('0');
    expect(document.activeElement).toBe(navButtons[9]!.element);

    // Sidebar collapse toggles aria-expanded, compact width, and enables right-side hover tooltips on collapsed items
    const expandedNavTooltips = wrapper
      .findAllComponents(Tooltip)
      .filter((t) => t.props('text') === 'Containers');
    expect(expandedNavTooltips[0]?.props('disabled')).toBe(true);

    const collapseBtn = wrapper.find('button[aria-label="Collapse sidebar"]');
    expect(collapseBtn.exists()).toBe(true);
    await collapseBtn.trigger('click');
    await flushPromises();
    expect(wrapper.find('button[aria-label="Expand sidebar"]').exists()).toBe(true);

    const tooltips = wrapper.findAllComponents(Tooltip);
    const containersTooltip = tooltips.find((t) => t.props('text') === 'Containers');
    expect(containersTooltip?.props('disabled')).toBe(false);
    expect(containersTooltip?.props('side')).toBe('right');
    expect(tooltips.some((t) => t.props('text') === 'Servers (2/3 online)')).toBe(true);
    expect(tooltips.some((t) => t.props('text') === 'Expand sidebar')).toBe(true);

    // Focusing a collapsed nav item actually opens its TooltipContent in the DOM (regression test for disabled -> enabled transition)
    const collapsedContainersBtn = wrapper.find('button[aria-label="Containers"]');
    expect(collapsedContainersBtn.exists()).toBe(true);
    await collapsedContainersBtn.trigger('focus');
    await flushPromises();
    expect(document.body.querySelector('[role="tooltip"]')?.textContent).toContain('Containers');
    await collapsedContainersBtn.trigger('blur');
    await flushPromises();

    // Sidebar has no Fleet status footer or theme toggle; top header holds the theme toggle
    expect(wrapper.find('button[aria-label^="Fleet status:"]').exists()).toBe(false);
    expect(wrapper.find('aside button[aria-label*="theme"]').exists()).toBe(false);

    const headerThemeBtn = wrapper.find('header button[aria-label*="theme"]');
    expect(headerThemeBtn.exists()).toBe(true);
    const initialThemeLabel = headerThemeBtn.attributes('aria-label');
    await headerThemeBtn.trigger('click');
    await flushPromises();
    expect(wrapper.find('header button[aria-label*="theme"]').attributes('aria-label')).not.toBe(
      initialThemeLabel,
    );

    // Server switcher on Overview shows All Servers + registered servers and switches scope/active server
    const serverStore = useServerStore();
    const initialServerId = serverStore.selectedServer?.id;
    const switcherBtn = wrapper.find('button[aria-label="Active server"]');
    expect(switcherBtn.exists()).toBe(true);
    expect(switcherBtn.text()).toContain('All Servers');
    await switcherBtn.trigger('click');
    await flushPromises();

    const options = Array.from(document.body.querySelectorAll('[role="option"]'));
    expect(options.length).toBe(serverStore.servers.length + 1);
    expect(options[0]?.textContent).toContain('All Servers');
    const secondServerOption = options[2] as HTMLButtonElement | undefined;
    expect(secondServerOption).toBeDefined();
    secondServerOption!.click();
    await flushPromises();
    expect(serverStore.overviewScope).toBe('single');
    expect(serverStore.selectedServer?.id).not.toBe(initialServerId);

    // Reopening ServerSwitcher and choosing All Servers switches back to fleet scope
    await switcherBtn.trigger('click');
    await flushPromises();
    const allServersOpt = document.body.querySelector(
      '[role="option"]',
    ) as HTMLButtonElement | null;
    expect(allServersOpt?.textContent).toContain('All Servers');
    allServersOpt!.click();
    await flushPromises();
    expect(serverStore.overviewScope).toBe('all');
    expect(switcherBtn.text()).toContain('All Servers');

    // Header command trigger has aria-keyshortcuts
    const cmdTrigger = wrapper.find('button[aria-label="Open command palette"]');
    expect(cmdTrigger.exists()).toBe(true);
    expect(cmdTrigger.attributes('aria-keyshortcuts')).toBe('Meta+K Control+K');

    // Brand SVG uses currentColor
    const expandBtn = wrapper.find('button[aria-label="Expand sidebar"]');
    await expandBtn.trigger('click');
    const brandSvg = wrapper.find('aside svg');
    expect(brandSvg.exists()).toBe(true);
    expect(brandSvg.html()).toContain('fill="currentColor"');

    // Command palette opens with Containers surfaced first, keeps search input borderless, and navigates via >page + ArrowDown + Enter
    await cmdTrigger.trigger('click');
    await flushPromises();
    const filterInput = document.body.querySelector(
      'input[aria-label="Filter commands"]',
    ) as HTMLInputElement | null;
    expect(filterInput).not.toBeNull();
    expect(filterInput!.className).toContain('focus-visible:outline-none');
    const firstOptionText = document.body.querySelector('[role="option"]')?.textContent ?? '';
    expect(firstOptionText).toContain('traefik-ingress');

    filterInput!.value = '> ';
    filterInput!.dispatchEvent(new Event('input', { bubbles: true }));
    await flushPromises();
    const pageOptions = Array.from(document.body.querySelectorAll('[role="option"]'));
    expect(pageOptions.every((el) => el.querySelector('svg') !== null)).toBe(true);
    expect(
      pageOptions.every((el) => !el.querySelector('svg')?.classList.contains('lucide-arrow-right')),
    ).toBe(true);
    filterInput!.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
    await flushPromises();
    filterInput!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    await flushPromises();
    expect(router.currentRoute.value.path).toBe('/servers');

    // Command palette supports multi-token search, inline Logs quick action, IME-safe Enter, scope cycling, and Recent items
    await cmdTrigger.trigger('click');
    await flushPromises();
    const containerFilterInput = document.body.querySelector(
      'input[aria-label="Filter commands"]',
    ) as HTMLInputElement | null;
    expect(containerFilterInput).not.toBeNull();
    containerFilterInput!.value = 'prod traefik';
    containerFilterInput!.dispatchEvent(new Event('input', { bubbles: true }));
    await flushPromises();

    const containerOptions = Array.from(document.body.querySelectorAll('[role="option"]'));
    expect(containerOptions.some((el) => el.textContent?.includes('traefik-ingress'))).toBe(true);

    // IME-composing Enter must NOT trigger navigation
    containerFilterInput!.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Enter', isComposing: true, bubbles: true }),
    );
    await flushPromises();
    expect(router.currentRoute.value.path).toBe('/servers');

    // Inline Logs quick action on the unified container row jumps straight to ?tab=logs
    const logsQuickBtn = document.body.querySelector(
      'button[aria-label="Open logs for traefik-ingress"]',
    ) as HTMLButtonElement | null;
    expect(logsQuickBtn).not.toBeNull();
    logsQuickBtn!.click();
    await flushPromises();
    expect(router.currentRoute.value.fullPath).toContain('/containers/srv-prod-eu-1/');
    expect(router.currentRoute.value.fullPath).toContain('tab=logs');

    // Reopening shows Recent jump + Clear search button + Tab scope cycling
    await cmdTrigger.trigger('click');
    await flushPromises();
    expect(document.body.textContent).toContain('Recent');
    const reopenedInput = document.body.querySelector(
      'input[aria-label="Filter commands"]',
    ) as HTMLInputElement;
    reopenedInput.value = 'acme-prod';
    reopenedInput.dispatchEvent(new Event('input', { bubbles: true }));
    await flushPromises();
    const clearPaletteBtn = document.body.querySelector(
      'button[aria-label="Clear command search"]',
    ) as HTMLButtonElement | null;
    expect(clearPaletteBtn).not.toBeNull();
    clearPaletteBtn!.click();
    await flushPromises();
    expect(reopenedInput.value).toBe('');

    reopenedInput.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true }));
    await flushPromises();
    const containersScopeBtn = Array.from(
      document.body.querySelectorAll('[aria-label="Search scope"] button'),
    ).find((b) => b.textContent?.includes('Containers'));
    expect(containersScopeBtn?.getAttribute('aria-pressed')).toBe('true');

    // Reset scope back to All
    const allScopeBtn = Array.from(
      document.body.querySelectorAll('[aria-label="Search scope"] button'),
    ).find((b) => b.textContent?.includes('All')) as HTMLButtonElement;
    allScopeBtn.click();
    await flushPromises();

    // Disconnected servers' cached containers are excluded from CommandPalette
    const connectionStore = useConnectionStore();
    const containerStore = useContainerStore();
    containerStore.setContainersForServer('srv-edge-03', [
      {
        id: 'ctr-disconnected-only',
        name: 'offline-only-ctr',
        image: 'busybox:latest',
        state: 'exited',
        status: 'Exited (0)',
        cpuPercent: 0,
        memoryUsedBytes: 0,
        memoryLimitBytes: 0,
        ports: [],
        createdAt: '2026-11-26T00:00:00Z',
      },
    ]);
    expect(connectionStore.isConnected('srv-edge-03')).toBe(false);
    await cmdTrigger.trigger('click');
    await flushPromises();
    expect(document.body.textContent).not.toContain('offline-only-ctr');

    // Command palette navigates to /images, /volumes, and /networks
    for (const target of [
      { label: 'Images', path: '/images' },
      { label: 'Volumes', path: '/volumes' },
      { label: 'Networks', path: '/networks' },
    ]) {
      const input = document.body.querySelector(
        'input[aria-label="Filter commands"]',
      ) as HTMLInputElement | null;
      if (!input) {
        await cmdTrigger.trigger('click');
        await flushPromises();
      }
      const activeInput = document.body.querySelector(
        'input[aria-label="Filter commands"]',
      ) as HTMLInputElement;
      activeInput.value = target.label;
      activeInput.dispatchEvent(new Event('input', { bubbles: true }));
      await flushPromises();
      activeInput.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
      await flushPromises();
      expect(router.currentRoute.value.path).toBe(target.path);
    }

    wrapper.unmount();
  });

  it('adjusts and resets UI font scale via Ctrl/Cmd +, -, and 0 shortcuts in App', async () => {
    setActivePinia(createPinia());
    const router = createAppRouter(true);
    await router.push('/');
    await router.isReady();

    const wrapper = mount(App, {
      global: { plugins: [router] },
      attachTo: document.body,
    });
    await flushPromises();

    const prefs = usePreferencesStore();
    expect(prefs.uiFontScale).toBe(100);

    const modOpts =
      navigator.platform && /mac|darwin/i.test(navigator.platform)
        ? { metaKey: true, ctrlKey: false }
        : { ctrlKey: true, metaKey: false };

    window.dispatchEvent(new KeyboardEvent('keydown', { key: '=', ...modOpts, bubbles: true }));
    await flushPromises();
    expect(prefs.uiFontScale).toBe(108);

    window.dispatchEvent(new KeyboardEvent('keydown', { key: '-', ...modOpts, bubbles: true }));
    await flushPromises();
    expect(prefs.uiFontScale).toBe(100);

    window.dispatchEvent(new KeyboardEvent('keydown', { key: '-', ...modOpts, bubbles: true }));
    await flushPromises();
    expect(prefs.uiFontScale).toBe(92);

    window.dispatchEvent(new KeyboardEvent('keydown', { key: '0', ...modOpts, bubbles: true }));
    await flushPromises();
    expect(prefs.uiFontScale).toBe(100);

    wrapper.unmount();
  });

  it('keeps MonitoringView alive across route navigation so host telemetry and 1m mode do not reset', async () => {
    setActivePinia(createPinia());
    const mock = createMockIpcAdapter();
    const startSpy = vi.spyOn(mock, 'hostMetricsStart');
    const stopSpy = vi.spyOn(mock, 'hostMetricsStop');
    setIpcClient(mock);

    const router = createAppRouter(true);
    await router.push('/monitoring');
    await router.isReady();

    const wrapper = mount(App, {
      global: { plugins: [router] },
      attachTo: document.body,
    });
    await flushPromises();

    expect(startSpy).toHaveBeenCalledTimes(1);
    const radio1m = wrapper.findAll('[role="radio"]').find((r) => r.text() === '1m');
    expect(radio1m).toBeDefined();
    expect(wrapper.text()).toContain('1m timeline');

    // Navigate to Containers and back to Monitoring
    await router.push('/containers');
    await flushPromises();
    expect(stopSpy).not.toHaveBeenCalled();

    await router.push('/monitoring');
    await flushPromises();

    // Stream was neither stopped nor restarted, and 1m mode stayed active
    expect(startSpy).toHaveBeenCalledTimes(1);
    expect(stopSpy).not.toHaveBeenCalled();
    expect(wrapper.text()).toContain('1m timeline');

    wrapper.unmount();
  });

  it('restores lastSelectedServerId and reconnects all lastConnectedServerIds on app launch', async () => {
    setActivePinia(createPinia());
    const mock = createMockIpcAdapter();
    // Simulate cold start where previously connected servers start DISCONNECTED
    await mock.serverDisconnect('srv-prod-eu-1');
    await mock.serverDisconnect('srv-core-mtls');
    await mock.preferencesSet({
      reconnectOnStartup: true,
      lastSelectedServerId: 'srv-core-mtls',
      lastConnectedServerIds: ['srv-prod-eu-1', 'srv-core-mtls'],
    });
    const connectSpy = vi.spyOn(mock, 'serverConnect');
    setIpcClient(mock);

    const router = createAppRouter(true);
    await router.push('/');
    await router.isReady();

    const wrapper = mount(App, {
      global: { plugins: [router] },
      attachTo: document.body,
    });
    await flushPromises();

    expect(connectSpy).toHaveBeenCalledWith('srv-prod-eu-1');
    expect(connectSpy).toHaveBeenCalledWith('srv-core-mtls');
    const serverStore = useServerStore();
    expect(serverStore.selectedServer?.id).toBe('srv-core-mtls');
    wrapper.unmount();
  });
});
