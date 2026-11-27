import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { flushPromises, mount } from '@vue/test-utils';
import { describe, expect, it } from 'vitest';
import { getChartThemePalette, getXtermThemePalette } from '@/lib/themeTokens';
import { cn } from '@/lib/utils';
import Badge from '@/components/ui/Badge.vue';
import BrandMark from '@/components/ui/BrandMark.vue';
import Button from '@/components/ui/Button.vue';
import Checkbox from '@/components/ui/Checkbox.vue';
import Dialog from '@/components/ui/Dialog.vue';
import Input from '@/components/ui/Input.vue';
import SearchInput from '@/components/ui/SearchInput.vue';
import Select from '@/components/ui/Select.vue';
import Skeleton from '@/components/ui/Skeleton.vue';
import Slider from '@/components/ui/Slider.vue';
import StatusDot from '@/components/ui/StatusDot.vue';
import Switch from '@/components/ui/Switch.vue';
import Tooltip from '@/components/ui/Tooltip.vue';

describe('UI Primitives & Design Tokens', () => {
  it('renders BrandMark using currentColor and solid black/white variants', () => {
    const wrapper = mount(BrandMark, { props: { size: 32, label: 'hako logo' } });
    const svg = wrapper.find('svg');
    expect(svg.exists()).toBe(true);
    expect(svg.attributes('role')).toBe('img');
    expect(svg.attributes('aria-label')).toBe('hako logo');
    expect(wrapper.html()).toContain('fill="currentColor"');
    expect(wrapper.html()).not.toContain('#000000');

    const blackVariant = mount(BrandMark, { props: { variant: 'black' } });
    expect(blackVariant.classes()).toContain('text-black');

    const whiteVariant = mount(BrandMark, { props: { variant: 'white' } });
    expect(whiteVariant.classes()).toContain('text-white');
  });

  it('renders Button and Badge variants cleanly without hover scale classes', () => {
    const btn = mount(Button, {
      props: { variant: 'destructive', size: 'sm' },
      slots: { default: 'Delete' },
    });
    expect(btn.attributes('type')).toBe('button');
    const buttonClasses = btn.classes().join(' ');
    expect(buttonClasses).not.toContain('scale');
    // Custom text sizes must not be merged away by Tailwind's color group.
    expect(buttonClasses).toContain('text-danger-fg');
    expect(buttonClasses).toContain('text-meta');

    const badge = mount(Badge, {
      props: { variant: 'success' },
      slots: { default: 'Connected' },
    });
    expect(badge.text()).toBe('Connected');
  });

  it('renders StatusDot tone and visible label', () => {
    const dot = mount(StatusDot, {
      props: { tone: 'danger', pulse: true },
      slots: { default: 'Offline' },
    });
    expect(dot.text()).toContain('Offline');
    expect(dot.html()).toContain('bg-danger');
  });

  it('emits Input and Checkbox updates cleanly', async () => {
    const input = mount(Input, { props: { modelValue: 'hello', ariaLabel: 'Host' } });
    await input.find('input').setValue('prod-1');
    expect(input.emitted('update:modelValue')?.[0]).toEqual(['prod-1']);

    const checkbox = mount(Checkbox, { props: { modelValue: false, ariaLabel: 'Force' } });
    await checkbox.find('button').trigger('click');
    expect(checkbox.emitted('update:modelValue')?.[0]).toEqual([true]);
  });

  it('renders Select with accessible trigger and Skeleton with aria-hidden', () => {
    const select = mount(Select, {
      props: {
        modelValue: 'a',
        options: [
          { value: 'a', label: 'Alpha' },
          { value: 'b', label: 'Beta' },
        ],
        ariaLabel: 'Choose option',
      },
    });
    expect(select.find('button').attributes('aria-label')).toBe('Choose option');

    const skeleton = mount(Skeleton, { props: { class: 'h-8 w-20' } });
    expect(skeleton.attributes('aria-hidden')).toBe('true');
  });

  it('configures no-flash theme bootstrap in index.html and zero gradients/hover-scale in tokens.css', () => {
    const indexHtml = readFileSync(resolve(__dirname, '../index.html'), 'utf-8');
    expect(indexHtml).toContain('<meta name="color-scheme" content="light dark"');
    expect(indexHtml).toContain("localStorage.getItem('hako:theme')");
    expect(indexHtml).toContain("localStorage.getItem('hako:appearance')");

    const tokensCss = readFileSync(resolve(__dirname, '../src/styles/tokens.css'), 'utf-8');
    expect(tokensCss).toContain(':root.dark');
    expect(tokensCss).toContain('@layer base');
    expect(tokensCss).toContain('#000000');
    expect(tokensCss).toContain('#0b0b0b');
    expect(tokensCss).toContain('#262626');
    expect(tokensCss).toContain('#737373');
    expect(tokensCss).toContain('#ffffff');
    expect(tokensCss).toContain('#e5e5e5');
    expect(tokensCss).toContain('--dv-font-scale');
    expect(tokensCss).not.toMatch(/#2563eb|#4d8dff/i);
    expect(tokensCss).toContain('scrollbar-color');
    expect(tokensCss).toContain('@supports not (scrollbar-color: auto)');
    expect(tokensCss).toContain('prefers-reduced-motion');
    expect(tokensCss).toContain('--dv-chart-cpu');
    expect(tokensCss).toContain('--dv-chart-memory');
    expect(tokensCss).toContain('--dv-chart-ingress');
    expect(tokensCss).toContain('--dv-chart-egress');
    expect(tokensCss).toContain('.dv-terminal .xterm .xterm-viewport');
    expect(tokensCss).toContain('--dv-shadow-menu');
    expect(tokensCss).toContain('--dv-shadow-overlay');
    expect(tokensCss).not.toMatch(/linear-gradient|radial-gradient|conic-gradient/i);
    expect(tokensCss).not.toMatch(/scale\(/i);

    const chartLight = getChartThemePalette('light');
    expect(chartLight.cpu).toBe('#0284c7');
    expect(chartLight.memory).toBe('#4f46e5');
    expect(chartLight.ingress).toBe('#0d9488');
    expect(chartLight.egress).toBe('#7c3aed');
    expect(chartLight.danger).toBe('#b91c1c');

    const xtermDark = getXtermThemePalette('dark');
    expect(xtermDark.background).toBe('#16191e');
    expect(xtermDark.foreground).toBe('#f3f5f8');
    expect(xtermDark.blue).toBe('#60a5fa');
    expect(xtermDark.cyan).toBe('#22d3ee');
    expect(xtermDark.magenta).toBe('#a78bfa');
    expect(xtermDark.brightGreen).toBe('#86efac');

    const tokyoNight = getXtermThemePalette('light', 'tokyo-night');
    expect(tokyoNight.background).toBe('#1a1b26');
    expect(tokyoNight.green).toBe('#9ece6a');
    expect(tokyoNight.cyan).toBe('#7dcfff');

    const merged = cn('text-2xs text-fg-muted');
    expect(merged).toContain('text-2xs');
    expect(merged).toContain('text-fg-muted');
  });

  it('renders SearchInput with match counts, clear button, Esc clear, and / focus shortcut', async () => {
    const wrapper = mount(SearchInput, {
      props: {
        modelValue: '',
        placeholder: 'Filter items...',
        ariaLabel: 'Filter items',
        matchCount: 3,
        totalCount: 12,
        slashFocus: true,
      },
      attachTo: document.body,
    });

    // Shows / hint when empty and unfocused
    expect(wrapper.text()).toContain('/');
    expect(wrapper.find('button[aria-label="Clear search"]').exists()).toBe(false);

    // Pressing / on window focuses the search input
    window.dispatchEvent(new KeyboardEvent('keydown', { key: '/', bubbles: true }));
    expect(document.activeElement).toBe(wrapper.find('input').element);

    // Typing shows match count + Clear button
    await wrapper.setProps({ modelValue: 'api' });
    expect(wrapper.text()).toContain('3/12');
    const clearBtn = wrapper.find('button[aria-label="Clear search"]');
    expect(clearBtn.exists()).toBe(true);

    await clearBtn.trigger('click');
    expect(wrapper.emitted('update:modelValue')?.[0]).toEqual(['']);

    // Pressing Escape inside non-empty input clears it
    await wrapper.find('input').trigger('keydown', { key: 'Escape' });
    expect(wrapper.emitted('update:modelValue')?.[1]).toEqual(['']);

    wrapper.unmount();
  });

  it('opens Dialog without mounting an auto-focused Close tooltip popup', async () => {
    const wrapper = mount(Dialog, {
      props: {
        open: true,
        title: 'Volume Details',
        description: 'api-gateway-data',
      },
      slots: {
        default: '<p>Body</p>',
      },
      attachTo: document.body,
    });
    await flushPromises();

    expect(wrapper.findComponent(Tooltip).exists()).toBe(false);
    expect(document.body.querySelector('[role="tooltip"]')).toBeNull();
    expect(document.body.querySelector('button[aria-label="Close dialog"]')).not.toBeNull();

    wrapper.unmount();
  });

  it('renders Reka Slider and Switch primitives without native range inputs', async () => {
    const slider = mount(Slider, {
      props: { modelValue: 2, min: 0, max: 5, step: 1, ariaLabel: 'Scale step' },
    });
    expect(slider.find('input[type="range"]').exists()).toBe(false);
    expect(slider.find('[role="slider"][aria-label="Scale step"]').exists()).toBe(true);
    slider.unmount();

    const toggle = mount(Switch, {
      props: { modelValue: false, ariaLabel: 'Reduce motion' },
    });
    const sw = toggle.find('button[role="switch"]');
    expect(sw.attributes('aria-checked')).toBe('false');
    await sw.trigger('click');
    expect(toggle.emitted('update:modelValue')?.[0]).toEqual([true]);
    toggle.unmount();
  });
});
