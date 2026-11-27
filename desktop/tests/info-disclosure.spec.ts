import { flushPromises, mount } from '@vue/test-utils';
import { describe, expect, it } from 'vitest';
import ErrorBanner from '@/components/ui/ErrorBanner.vue';
import InfoDisclosure from '@/components/ui/InfoDisclosure.vue';
import { usePlatformShortcuts } from '@/composables/usePlatformShortcuts';
import { formatBytes, formatShortId, isSensitiveEnvKey } from '@/utils/formatters';

describe('InfoDisclosure, usePlatformShortcuts, and helpers', () => {
  it('renders InfoDisclosure as focusable button with aria-label and toggles popover on click', async () => {
    const wrapper = mount(InfoDisclosure, {
      props: {
        label: 'About fingerprint pinning',
        shortText: 'Pins server certificate SHA-256.',
        longText: 'Verify out-of-band before enrollment.',
      },
      attachTo: document.body,
    });

    const btn = wrapper.find('button');
    expect(btn.exists()).toBe(true);
    expect(btn.attributes('type')).toBe('button');
    expect(btn.attributes('aria-label')).toBe('About fingerprint pinning');
    expect(btn.attributes('aria-expanded')).toBe('false');

    await btn.trigger('click');
    await flushPromises();
    expect(btn.attributes('aria-expanded')).toBe('true');
    expect(document.body.textContent).toContain('Pins server certificate SHA-256.');
    expect(document.body.textContent).toContain('Verify out-of-band before enrollment.');

    await btn.trigger('keydown', { key: 'Escape' });
    await flushPromises();
    expect(btn.attributes('aria-expanded')).toBe('false');

    wrapper.unmount();
  });

  it('formats platform shortcuts as ⌘K on macOS and Ctrl+K on Linux/Windows', () => {
    const mac = usePlatformShortcuts('MacIntel');
    expect(mac.isMac.value).toBe(true);
    expect(mac.formatShortcut('K')).toBe('⌘K');

    const linux = usePlatformShortcuts('Linux x86_64');
    expect(linux.isMac.value).toBe(false);
    expect(linux.formatShortcut('K')).toBe('Ctrl+K');

    const win = usePlatformShortcuts('Win32');
    expect(win.isMac.value).toBe(false);
    expect(win.formatShortcut('K')).toBe('Ctrl+K');
  });

  it('renders ErrorBanner with Retry action only when retryable', async () => {
    const retryable = mount(ErrorBanner, {
      props: {
        error: {
          code: 'DOCKER_UNAVAILABLE',
          message: 'Docker socket unreachable.',
          retryable: true,
        },
      },
    });
    expect(retryable.text()).toContain('DOCKER_UNAVAILABLE');
    const retryBtn = retryable.find('button');
    expect(retryBtn.exists()).toBe(true);
    await retryBtn.trigger('click');
    expect(retryable.emitted('retry')).toHaveLength(1);

    const fatal = mount(ErrorBanner, {
      props: {
        error: {
          code: 'CERTIFICATE_INVALID',
          message: 'Fingerprint mismatch.',
          retryable: false,
        },
      },
    });
    expect(fatal.find('button').exists()).toBe(false);
  });

  it('formats bytes, short IDs, and identifies sensitive env keys', () => {
    expect(formatBytes(0)).toBe('0 B');
    expect(formatBytes(1024 * 1024)).toBe('1.0 MiB');
    expect(formatShortId('abcdef1234567890')).toBe('abcdef123456');
    expect(isSensitiveEnvKey('POSTGRES_PASSWORD')).toBe(true);
    expect(isSensitiveEnvKey('JWT_SECRET')).toBe(true);
    expect(isSensitiveEnvKey('NODE_ENV')).toBe(false);
  });
});
