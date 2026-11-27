import { createPinia, setActivePinia } from 'pinia';
import { flushPromises, mount } from '@vue/test-utils';
import { describe, expect, it } from 'vitest';
import SettingsView from '@/features/settings/SettingsView.vue';
import { setIpcClient } from '@/services/tauri/client';
import { createMockIpcAdapter, MOCK_DEFAULT_FINGERPRINT } from '@/services/tauri/mockAdapter';
import { usePreferencesStore } from '@/stores/preferences';

describe('SettingsView & CertificatesTab', () => {
  it('renders General, Appearance, Security & Certificates, and About tabs with InfoDisclosure and visible security notice', async () => {
    setActivePinia(createPinia());
    setIpcClient(createMockIpcAdapter());
    const prefs = usePreferencesStore();
    await prefs.initPreferences();

    const wrapper = mount(SettingsView, { attachTo: document.body });
    await flushPromises();

    // General tab has styled Reka controls and ! InfoDisclosure buttons (Terminal Font Size moved to Appearance)
    expect(wrapper.text()).toContain('Metrics Refresh Interval');
    expect(wrapper.text()).toContain('Monitoring Timeline Window');
    expect(wrapper.text()).toContain('Reconnect on Launch');
    expect(wrapper.text()).toContain('Auto-Delete Events After');
    expect(wrapper.text()).toContain('Auto-Delete Logs After');
    expect(wrapper.text()).not.toContain('Terminal Font Size');
    expect(prefs.metricsTimelineMinutes).toBe(1);
    expect(prefs.eventsRetentionDays).toBe(7);
    expect(prefs.logsRetentionDays).toBe(7);
    expect(prefs.reconnectOnStartup).toBe(true);
    expect(wrapper.find('select').exists()).toBe(false);
    expect(wrapper.find('button[aria-label="About metrics refresh interval"]').exists()).toBe(true);
    expect(wrapper.find('button[aria-label="About monitoring timeline window"]').exists()).toBe(
      true,
    );

    const reconnectSwitch = wrapper.find('button[role="switch"][aria-label="Reconnect on launch"]');
    await reconnectSwitch.trigger('click');
    await flushPromises();
    expect(prefs.reconnectOnStartup).toBe(false);

    await prefs.updatePreferences({
      metricsTimelineMinutes: 30,
      eventsRetentionDays: 14,
      logsRetentionDays: 3,
    });
    expect(prefs.metricsTimelineMinutes).toBe(30);
    expect(prefs.eventsRetentionDays).toBe(14);
    expect(prefs.logsRetentionDays).toBe(3);

    // Switch to Appearance tab
    const appearanceTab = wrapper.findAll('[role="tab"]').find((t) => t.text() === 'Appearance');
    expect(appearanceTab).toBeDefined();
    await appearanceTab!.trigger('mousedown', { button: 0 });
    await appearanceTab!.trigger('click');
    await flushPromises();

    await prefs.setTheme('dark');
    expect(document.documentElement.classList.contains('dark')).toBe(true);

    // Accent swatch selection updates data-accent
    const steelAccent = wrapper.find('button[aria-label="Accent Steel"]');
    expect(steelAccent.exists()).toBe(true);
    await steelAccent.trigger('click');
    await flushPromises();
    expect(prefs.accent).toBe('steel');
    expect(document.documentElement.dataset.accent).toBe('steel');

    // Nagi-style Interface Text Size control: A+ / tick / Reset + live preview scale
    expect(wrapper.text()).toContain('Interface Text Size');
    expect(wrapper.text()).toContain('100% · 13px');
    const preview = wrapper.find('[data-testid="text-resize-preview"]');
    expect(preview.exists()).toBe(true);

    const increaseBtn = wrapper.find('button[aria-label="Increase text size"]');
    await increaseBtn.trigger('click');
    await flushPromises();
    expect(prefs.uiFontScale).toBe(108);
    expect(document.documentElement.style.getPropertyValue('--dv-font-scale')).toBe('1.08');
    expect(preview.attributes('style')).toContain('--dv-font-scale: 1.08');

    const tick125 = wrapper.find('button[aria-label="Set interface text size to 125%"]');
    await tick125.trigger('click');
    await flushPromises();
    expect(prefs.uiFontScale).toBe(125);

    const resetBtn = wrapper.find('button[aria-label="Reset interface text size"]');
    expect(resetBtn.exists()).toBe(true);
    await resetBtn.trigger('click');
    await flushPromises();
    expect(prefs.uiFontScale).toBe(100);
    expect(wrapper.find('button[aria-label="Reset interface text size"]').exists()).toBe(false);

    // Terminal Appearance color palette, stepped font resize, Reset & live ANSI preview
    const tokyoPalette = wrapper
      .findAll('[aria-label="Terminal color palette"] [role="radio"]')
      .find((r) => r.text() === 'Tokyo Night');
    expect(tokyoPalette).toBeDefined();
    await tokyoPalette!.trigger('click');
    await flushPromises();
    expect(prefs.terminalTheme).toBe('tokyo-night');
    const termPreview = wrapper.find('[data-testid="terminal-color-preview"]');
    expect(termPreview.attributes('style')).toContain('#1a1b26');

    const incTerminalBtn = wrapper.find('button[aria-label="Increase terminal font size"]');
    await incTerminalBtn.trigger('click');
    await flushPromises();
    expect(prefs.terminalFontSize).toBe(14);
    expect(termPreview.attributes('style')).toContain('font-size: 14px');

    const resetTermBtn = wrapper.find('button[aria-label="Reset terminal font size"]');
    expect(resetTermBtn.exists()).toBe(true);
    await resetTermBtn.trigger('click');
    await flushPromises();
    expect(prefs.terminalFontSize).toBe(13);

    // Density, Reduce Motion, and High-Contrast Borders
    const compactDensity = wrapper
      .findAll('[aria-label="Interface density"] [role="radio"]')
      .find((r) => r.text() === 'Compact');
    await compactDensity!.trigger('click');
    await flushPromises();
    expect(prefs.density).toBe('compact');
    expect(document.documentElement.dataset.density).toBe('compact');

    const reduceMotionSwitch = wrapper.find('button[role="switch"][aria-label="Reduce motion"]');
    await reduceMotionSwitch.trigger('click');
    await flushPromises();
    expect(prefs.reducedMotion).toBe(true);
    expect(document.documentElement.dataset.reducedMotion).toBe('true');

    const contrastSwitch = wrapper.find(
      'button[role="switch"][aria-label="High-contrast borders"]',
    );
    await contrastSwitch.trigger('click');
    await flushPromises();
    expect(prefs.highContrast).toBe(true);
    expect(document.documentElement.dataset.contrast).toBe('high');

    // Switch to Storage & Cache tab
    const storageTab = wrapper.findAll('[role="tab"]').find((t) => t.text().includes('Storage'));
    expect(storageTab).toBeDefined();
    await storageTab!.trigger('mousedown', { button: 0 });
    await storageTab!.trigger('click');
    await flushPromises();

    expect(wrapper.text()).toContain('Total App Storage');
    expect(wrapper.text()).toContain('Stored Data Breakdown');
    const clearCacheBtn = wrapper.findAll('button').find((b) => b.text().includes('Clear Cache'));
    expect(clearCacheBtn).toBeDefined();
    await clearCacheBtn!.trigger('click');
    await flushPromises();
    expect(wrapper.text()).toContain('Cleared telemetry cache');

    // Switch to Security & Certificates tab
    const securityTab = wrapper.findAll('[role="tab"]').find((t) => t.text().includes('Security'));
    expect(securityTab).toBeDefined();
    await securityTab!.trigger('mousedown', { button: 0 });
    await securityTab!.trigger('click');
    await flushPromises();

    expect(wrapper.text()).toContain('hako-agent revoke');
    expect(wrapper.text()).toContain(MOCK_DEFAULT_FINGERPRINT);

    // Switch to About tab
    const aboutTab = wrapper.findAll('[role="tab"]').find((t) => t.text() === 'About');
    expect(aboutTab).toBeDefined();
    await aboutTab!.trigger('mousedown', { button: 0 });
    await aboutTab!.trigger('click');
    await flushPromises();

    expect(wrapper.text()).toContain('Hako Desktop');
    expect(wrapper.find('svg[aria-label="Hako mark"]').html()).toContain('fill="currentColor"');

    wrapper.unmount();
  });
});
