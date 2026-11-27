import { createPinia, setActivePinia } from 'pinia';
import { flushPromises, mount } from '@vue/test-utils';
import { describe, expect, it, vi } from 'vitest';
import ContainerTerminal from '@/components/terminal/ContainerTerminal.vue';
import { useTerminal } from '@/composables/useTerminal';
import type { IpcChannel } from '@/services/tauri/channel';
import { setIpcClient } from '@/services/tauri/client';
import { createMockIpcAdapter } from '@/services/tauri/mockAdapter';
import { usePreferencesStore } from '@/stores/preferences';
import type { TerminalStreamEvent } from '@/types/ipc';

describe('useTerminal & ContainerTerminal', () => {
  it('streams Uint8Array bytes, handles resize and exit, and closes session cleanly', async () => {
    setActivePinia(createPinia());
    const mock = createMockIpcAdapter();
    let capturedChannel: IpcChannel<TerminalStreamEvent> | null = null;
    const origOpen = mock.terminalOpen;
    mock.terminalOpen = vi.fn(async (cfg, ch) => {
      capturedChannel = ch;
      return origOpen(cfg, ch);
    });
    const writeSpy = vi.spyOn(mock, 'terminalWrite');
    const resizeSpy = vi.spyOn(mock, 'terminalResize');
    const closeSpy = vi.spyOn(mock, 'terminalClose');
    setIpcClient(mock);

    const { tabs, openTab, registerOutputSink, sendInput, resizeTab, closeTab } = useTerminal();

    const chunks: Uint8Array[] = [];
    const tabId = await openTab('srv-prod-eu-1', 'a1f92c84d110', 'traefik-ingress #1', 80, 24);
    registerOutputSink(tabId, (bytes) => chunks.push(bytes));

    // Simulate initial output buffered before sink is registered (as in ContainerTerminal.vue)
    expect(chunks.length).toBe(1);
    expect(new TextDecoder().decode(chunks[0])).toContain('Connected to traefik-ingress');

    // Send command as Uint8Array via sendInput
    await sendInput(tabId, 'pwd\r');
    expect(writeSpy).toHaveBeenCalledTimes(1);
    expect(writeSpy.mock.calls[0]?.[1]).toBeInstanceOf(Uint8Array);
    expect(chunks.length).toBeGreaterThan(1);

    await resizeTab(tabId, 120, 40);
    expect(resizeSpy).toHaveBeenCalledWith(expect.any(String), { cols: 120, rows: 40 });

    // Simulate exit event
    capturedChannel?.emit({ type: 'exit', exitCode: 0 });
    expect(tabs.value[0]?.status).toBe('exited');
    expect(tabs.value[0]?.exitCode).toBe(0);

    await closeTab(tabId);
    expect(closeSpy).toHaveBeenCalledTimes(1);
    expect(tabs.value).toHaveLength(0);
  });

  it('opens a tab on mount and cleans up terminalClose on unmount', async () => {
    setActivePinia(createPinia());
    const mock = createMockIpcAdapter();
    const closeSpy = vi.spyOn(mock, 'terminalClose');
    setIpcClient(mock);

    const wrapper = mount(ContainerTerminal, {
      props: {
        serverId: 'srv-prod-eu-1',
        containerId: 'a1f92c84d110',
        containerName: 'traefik-ingress',
      },
    });
    await flushPromises();

    expect(wrapper.text()).toContain('traefik-ingress #1');
    expect(wrapper.text()).toContain('Connected');

    // Open second tab
    const newTabBtn = wrapper.find('button[aria-label="New terminal tab"]');
    await newTabBtn.trigger('click');
    await flushPromises();
    expect(wrapper.text()).toContain('traefik-ingress #2');

    // Switching terminal color palette updates the viewport background color
    const prefs = usePreferencesStore();
    await prefs.updatePreferences({ terminalTheme: 'tokyo-night' });
    await flushPromises();
    const viewport = wrapper.find('[aria-label^="Terminal viewport"]').element.parentElement;
    expect(viewport?.getAttribute('style')).toContain('#1a1b26');

    wrapper.unmount();
    await flushPromises();
    expect(closeSpy).toHaveBeenCalledTimes(2);
  });

  it('closes session immediately if component unmounts while terminalOpen is in flight', async () => {
    setActivePinia(createPinia());
    const mock = createMockIpcAdapter();
    let resolveOpen!: (id: string) => void;
    mock.terminalOpen = vi.fn(
      () =>
        new Promise<string>((resolve) => {
          resolveOpen = resolve;
        }),
    );
    const closeSpy = vi.spyOn(mock, 'terminalClose');
    setIpcClient(mock);

    const wrapper = mount(ContainerTerminal, {
      props: {
        serverId: 'srv-prod-eu-1',
        containerId: 'a1f92c84d110',
        containerName: 'traefik-ingress',
      },
    });
    await flushPromises();

    // Unmount before terminalOpen resolves
    expect(wrapper.text()).toContain('Connecting…');
    wrapper.unmount();
    resolveOpen('term-inflight-1');
    await flushPromises();

    expect(closeSpy).toHaveBeenCalledWith('term-inflight-1');
  });

  it('passes selected shell command to terminalOpen when opening a new tab', async () => {
    setActivePinia(createPinia());
    const mock = createMockIpcAdapter();
    const openSpy = vi.spyOn(mock, 'terminalOpen');
    setIpcClient(mock);

    const wrapper = mount(ContainerTerminal, {
      props: {
        serverId: 'srv-prod-eu-1',
        containerId: 'a1f92c84d110',
        containerName: 'traefik-ingress',
      },
      attachTo: document.body,
    });
    await flushPromises();

    expect(openSpy.mock.calls[0]?.[0].command).toEqual(['/bin/sh']);

    const shellTrigger = wrapper.find('button[aria-label="Shell command"]');
    expect(shellTrigger.exists()).toBe(true);
    await shellTrigger.trigger('keydown', { key: 'Enter' });
    await flushPromises();

    const bashOption = Array.from(document.body.querySelectorAll('[role="option"]')).find((el) =>
      el.textContent?.includes('/bin/bash'),
    ) as HTMLElement | undefined;
    expect(bashOption).toBeDefined();
    bashOption!.dispatchEvent(
      new PointerEvent('pointerdown', { bubbles: true, cancelable: true, button: 0 }),
    );
    bashOption!.dispatchEvent(
      new PointerEvent('pointerup', { bubbles: true, cancelable: true, button: 0 }),
    );
    bashOption!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    await flushPromises();

    const newTabBtn = wrapper.find('button[aria-label="New terminal tab"]');
    await newTabBtn.trigger('click');
    await flushPromises();
    expect(openSpy.mock.calls[1]?.[0].command).toEqual(['/bin/bash']);

    wrapper.unmount();
  });
});
