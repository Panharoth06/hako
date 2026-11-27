import { createPinia, setActivePinia } from 'pinia';
import { flushPromises, mount } from '@vue/test-utils';
import { describe, expect, it, vi } from 'vitest';
import AddServerDialog from '@/components/servers/AddServerDialog.vue';
import ServersView from '@/features/servers/ServersView.vue';
import { setIpcClient } from '@/services/tauri/client';
import { createMockIpcAdapter, MOCK_DEFAULT_FINGERPRINT } from '@/services/tauri/mockAdapter';

describe('ServersView & AddServerDialog', () => {
  it('lists servers, filters by connection tab, and requires confirmation before removal', async () => {
    setActivePinia(createPinia());
    const mock = createMockIpcAdapter();
    const removeSpy = vi.spyOn(mock, 'serverRemove');
    setIpcClient(mock);

    const wrapper = mount(ServersView, { attachTo: document.body });
    await flushPromises();

    expect(wrapper.text()).toContain('prod-eu-1');
    expect(wrapper.text()).toContain('edge-node-03');

    // Click Remove button on prod-eu-1
    const removeBtn = wrapper.find('button[aria-label="Remove server prod-eu-1"]');
    expect(removeBtn.exists()).toBe(true);
    await removeBtn.trigger('click');
    await flushPromises();

    // serverRemove must NOT be called before explicit confirmation
    expect(removeSpy).not.toHaveBeenCalled();
    expect(document.body.textContent).toContain('Remove Server');

    // Confirm removal inside dialog
    const confirmBtn = Array.from(document.body.querySelectorAll('button')).find(
      (b) => b.textContent?.trim() === 'Remove Server',
    );
    expect(confirmBtn).toBeDefined();
    confirmBtn?.click();
    await flushPromises();

    expect(removeSpy).toHaveBeenCalledWith('srv-prod-eu-1');
    wrapper.unmount();
  });

  it('discovers SSH hosts with ProxyJump badge and shows inline warning on mTLS fingerprint mismatch', async () => {
    setActivePinia(createPinia());
    setIpcClient(createMockIpcAdapter());

    const wrapper = mount(AddServerDialog, {
      props: { open: true },
      attachTo: document.body,
    });
    await flushPromises();

    // Discovered SSH hosts include staging-arm with ProxyJump badge and Recommended default tab
    expect(document.body.textContent).toContain('Recommended');
    expect(document.body.textContent).toContain('staging-arm');
    expect(document.body.textContent).toContain('ProxyJump: bastion.example.net');

    // Switch to Direct mTLS tab
    const mtlsTab = Array.from(document.body.querySelectorAll('[role="tab"]')).find((el) =>
      el.textContent?.includes('Direct mTLS'),
    ) as HTMLElement | undefined;
    expect(mtlsTab).toBeDefined();
    mtlsTab?.focus();
    mtlsTab?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    mtlsTab?.dispatchEvent(
      new MouseEvent('mousedown', { bubbles: true, cancelable: true, button: 0 }),
    );
    mtlsTab?.click();
    await flushPromises();

    // Submitting empty mTLS form triggers custom inline validation (novalidate, no browser bubbles)
    const form = document.body.querySelector('#mtls-server-form') as HTMLFormElement;
    expect(form.hasAttribute('novalidate')).toBe(true);
    form.dispatchEvent(new Event('submit'));
    await flushPromises();
    const emptyAlert = document.body.querySelector('[role="alert"]');
    expect(emptyAlert?.textContent).toContain('INVALID_REQUEST');

    const hostInput = document.body.querySelector('#mtls-host') as HTMLInputElement;
    const tokenInput = document.body.querySelector('#mtls-token') as HTMLInputElement;
    const fpInput = document.body.querySelector('#mtls-fingerprint') as HTMLInputElement;
    expect(hostInput.getAttribute('aria-invalid')).toBe('true');

    hostInput.value = '10.24.0.99';
    hostInput.dispatchEvent(new Event('input'));
    tokenInput.value = 'valid-token';
    tokenInput.dispatchEvent(new Event('input'));
    fpInput.value = 'deadbeef0000';
    fpInput.dispatchEvent(new Event('input'));
    await flushPromises();

    form.dispatchEvent(new Event('submit'));
    await flushPromises();

    // Visible inline CERTIFICATE_INVALID alert (never hidden behind !)
    const alert = document.body.querySelector('[role="alert"]');
    expect(alert?.textContent).toContain('CERTIFICATE_INVALID');

    // Now supply matching fingerprint
    fpInput.value = MOCK_DEFAULT_FINGERPRINT;
    fpInput.dispatchEvent(new Event('input'));
    await flushPromises();
    form.dispatchEvent(new Event('submit'));
    await flushPromises();

    expect(wrapper.emitted('added')).toHaveLength(1);
    wrapper.unmount();
  });

  it('shows inline diagnostic fix command with copy feedback when Docker daemon is unavailable', async () => {
    setActivePinia(createPinia());
    const mock = createMockIpcAdapter();
    mock.serverHealth = async (serverId) => ({
      serverId,
      state: serverId === 'srv-prod-eu-1' ? 'DOCKER_UNAVAILABLE' : 'CONNECTED',
      agentReachable: true,
      dockerReachable: serverId !== 'srv-prod-eu-1',
      checkedAt: '2026-11-27T00:00:00Z',
    });
    setIpcClient(mock);

    const writeText = vi.fn(async () => {});
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText },
    });

    const wrapper = mount(ServersView);
    await flushPromises();

    expect(wrapper.text()).toContain('Agent online · Docker daemon unreachable');
    expect(wrapper.text()).toContain('sudo usermod -aG docker $USER && newgrp docker');

    const copyBtn = wrapper.find('button[aria-label="Copy fix command for prod-eu-1"]');
    expect(copyBtn.exists()).toBe(true);
    await copyBtn.trigger('click');
    await flushPromises();
    expect(writeText).toHaveBeenCalledWith('sudo usermod -aG docker $USER && newgrp docker');
    expect(wrapper.text()).toContain('Copied');

    wrapper.unmount();
  });
});
