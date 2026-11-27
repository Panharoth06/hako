import { computed, ref } from 'vue';
import { defineStore } from 'pinia';
import { getIpcClient } from '@/services/tauri/client';
import type {
  AccentPreference,
  DensityPreference,
  MonitoringTimelineMinutes,
  RetentionDays,
  TerminalThemePreference,
  ThemePreference,
  UserPreferences,
} from '@/types/ipc';

const THEME_STORAGE_KEY = 'hako:theme';
const APPEARANCE_STORAGE_KEY = 'hako:appearance';

export const DEFAULT_METRICS_TIMELINE_MINUTES: MonitoringTimelineMinutes = 1;
export const MONITORING_TIMELINE_OPTIONS: readonly MonitoringTimelineMinutes[] = [1, 5, 15, 30, 60];

export const DEFAULT_RETENTION_DAYS: RetentionDays = 7;
export const RETENTION_DAY_OPTIONS: readonly RetentionDays[] = [1, 3, 7, 14, 30];

export const UI_FONT_SCALE_STEPS = [85, 92, 100, 108, 115, 125] as const;
export type UiFontScaleStep = (typeof UI_FONT_SCALE_STEPS)[number];
export const DEFAULT_UI_FONT_SCALE: UiFontScaleStep = 100;

export const TERMINAL_FONT_SIZE_MIN = 11;
export const TERMINAL_FONT_SIZE_MAX = 18;
export const DEFAULT_TERMINAL_FONT_SIZE = 13;

export const ACCENT_OPTIONS: ReadonlyArray<{
  value: AccentPreference;
  label: string;
  lightSwatch: string;
  darkSwatch: string;
}> = [
  { value: 'monochrome', label: 'Monochrome', lightSwatch: '#000000', darkSwatch: '#ffffff' },
  { value: 'steel', label: 'Steel', lightSwatch: '#0369a1', darkSwatch: '#38bdf8' },
  { value: 'teal', label: 'Teal', lightSwatch: '#0f766e', darkSwatch: '#2dd4bf' },
  { value: 'amber', label: 'Amber', lightSwatch: '#b45309', darkSwatch: '#fbbf24' },
];

export const DENSITY_OPTIONS: ReadonlyArray<{ value: DensityPreference; label: string }> = [
  { value: 'compact', label: 'Compact' },
  { value: 'default', label: 'Default' },
  { value: 'comfortable', label: 'Comfortable' },
];

export const TERMINAL_THEME_OPTIONS: ReadonlyArray<{
  value: TerminalThemePreference;
  label: string;
  description: string;
}> = [
  { value: 'auto', label: 'Match UI', description: 'Follows light or dark theme' },
  { value: 'tokyo-night', label: 'Tokyo Night', description: 'Deep indigo with crisp ANSI' },
  { value: 'nord', label: 'Nord', description: 'Arctic slate with frost tones' },
  { value: 'one-dark', label: 'One Dark', description: 'Balanced charcoal syntax palette' },
  { value: 'solarized-light', label: 'Solarized Light', description: 'Warm paper contrast' },
];

export function normalizeTimelineMinutes(value: unknown): MonitoringTimelineMinutes {
  if (value === 1 || value === 5 || value === 15 || value === 30 || value === 60) {
    return value;
  }
  return DEFAULT_METRICS_TIMELINE_MINUTES;
}

export function normalizeRetentionDays(value: unknown): RetentionDays {
  if (value === 1 || value === 3 || value === 7 || value === 14 || value === 30) {
    return value;
  }
  return DEFAULT_RETENTION_DAYS;
}

export function normalizeAccent(value: unknown): AccentPreference {
  if (value === 'monochrome' || value === 'steel' || value === 'teal' || value === 'amber') {
    return value;
  }
  return 'monochrome';
}

export function normalizeDensity(value: unknown): DensityPreference {
  if (value === 'compact' || value === 'default' || value === 'comfortable') {
    return value;
  }
  return 'default';
}

export function normalizeTerminalTheme(value: unknown): TerminalThemePreference {
  if (
    value === 'auto' ||
    value === 'tokyo-night' ||
    value === 'nord' ||
    value === 'one-dark' ||
    value === 'solarized-light'
  ) {
    return value;
  }
  return 'auto';
}

export function normalizeUiFontScale(value: unknown): UiFontScaleStep {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    return DEFAULT_UI_FONT_SCALE;
  }
  let closest: UiFontScaleStep = DEFAULT_UI_FONT_SCALE;
  let minDiff = Infinity;
  for (const step of UI_FONT_SCALE_STEPS) {
    const diff = Math.abs(step - value);
    if (diff < minDiff) {
      minDiff = diff;
      closest = step;
    }
  }
  return closest;
}

export function normalizeTerminalFontSize(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    return DEFAULT_TERMINAL_FONT_SIZE;
  }
  return Math.max(TERMINAL_FONT_SIZE_MIN, Math.min(TERMINAL_FONT_SIZE_MAX, Math.round(value)));
}

function readSystemDark(): boolean {
  if (typeof window === 'undefined' || !window.matchMedia) return false;
  return window.matchMedia('(prefers-color-scheme: dark)').matches;
}

function readSystemReducedMotion(): boolean {
  if (typeof window === 'undefined' || !window.matchMedia) return false;
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

export const usePreferencesStore = defineStore('preferences', () => {
  const theme = ref<ThemePreference>('system');
  const systemDark = ref<boolean>(readSystemDark());
  const systemReducedMotion = ref<boolean>(readSystemReducedMotion());
  const accent = ref<AccentPreference>('monochrome');
  const uiFontScale = ref<UiFontScaleStep>(DEFAULT_UI_FONT_SCALE);
  const density = ref<DensityPreference>('default');
  const reducedMotion = ref<boolean>(false);
  const highContrast = ref<boolean>(false);
  const terminalTheme = ref<TerminalThemePreference>('auto');
  const metricsIntervalSeconds = ref<number>(2);
  const metricsTimelineMinutes = ref<MonitoringTimelineMinutes>(DEFAULT_METRICS_TIMELINE_MINUTES);
  const logTailCap = ref<number>(2000);
  const terminalFontSize = ref<number>(DEFAULT_TERMINAL_FONT_SIZE);
  const reconnectOnStartup = ref<boolean>(true);
  const backgroundContainerStats = ref<boolean>(true);
  const lastSelectedServerId = ref<string | null>(null);
  const lastConnectedServerIds = ref<string[]>([]);
  const eventsRetentionDays = ref<RetentionDays>(DEFAULT_RETENTION_DAYS);
  const logsRetentionDays = ref<RetentionDays>(DEFAULT_RETENTION_DAYS);
  const initialized = ref(false);

  let mediaListenerAttached = false;

  const resolvedTheme = computed<'light' | 'dark'>(() => {
    if (theme.value === 'dark') return 'dark';
    if (theme.value === 'light') return 'light';
    return systemDark.value ? 'dark' : 'light';
  });

  const effectiveReducedMotion = computed(() => reducedMotion.value || systemReducedMotion.value);

  function applyThemeToDom() {
    if (typeof document === 'undefined') return;
    const resolved = resolvedTheme.value;
    const root = document.documentElement;

    let styleEl: HTMLStyleElement | null = null;
    if (document.head) {
      styleEl = document.createElement('style');
      styleEl.textContent = '*,*::before,*::after{transition:none !important}';
      document.head.appendChild(styleEl);
      void document.body?.offsetHeight;
    }

    root.classList.toggle('dark', resolved === 'dark');
    root.style.colorScheme = resolved;
    root.dataset.theme = resolved;
    root.dataset.accent = accent.value;
    root.dataset.density = density.value;
    root.dataset.reducedMotion = String(reducedMotion.value);
    root.dataset.contrast = highContrast.value ? 'high' : 'normal';
    root.style.setProperty('--dv-font-scale', String(uiFontScale.value / 100));

    if (styleEl) {
      const cleanup = () => {
        styleEl?.remove();
      };
      if (typeof requestAnimationFrame === 'function') {
        requestAnimationFrame(() => {
          requestAnimationFrame(cleanup);
        });
      } else {
        cleanup();
      }
    }

    try {
      localStorage.setItem(THEME_STORAGE_KEY, theme.value);
      localStorage.setItem(
        APPEARANCE_STORAGE_KEY,
        JSON.stringify({
          accent: accent.value,
          uiFontScale: uiFontScale.value,
          density: density.value,
          reducedMotion: reducedMotion.value,
          highContrast: highContrast.value,
          terminalTheme: terminalTheme.value,
        }),
      );
    } catch {
      // Ignore storage access errors
    }
  }

  function attachSystemThemeListener() {
    if (mediaListenerAttached || typeof window === 'undefined' || !window.matchMedia) return;
    const mql = window.matchMedia('(prefers-color-scheme: dark)');
    systemDark.value = mql.matches;
    const onChange = (event: MediaQueryListEvent) => {
      systemDark.value = event.matches;
      if (theme.value === 'system') {
        applyThemeToDom();
      }
    };
    if (typeof mql.addEventListener === 'function') {
      mql.addEventListener('change', onChange);
    }

    const motionMql = window.matchMedia('(prefers-reduced-motion: reduce)');
    systemReducedMotion.value = motionMql.matches;
    const onMotionChange = (event: MediaQueryListEvent) => {
      systemReducedMotion.value = event.matches;
    };
    if (typeof motionMql.addEventListener === 'function') {
      motionMql.addEventListener('change', onMotionChange);
    }

    mediaListenerAttached = true;
  }

  async function initPreferences() {
    attachSystemThemeListener();
    let hasStoredTheme = false;
    let hasStoredAppearance = false;
    try {
      const storedTheme = localStorage.getItem(THEME_STORAGE_KEY);
      if (storedTheme === 'light' || storedTheme === 'dark' || storedTheme === 'system') {
        theme.value = storedTheme;
        hasStoredTheme = true;
      }
      const rawAppearance = localStorage.getItem(APPEARANCE_STORAGE_KEY);
      if (rawAppearance) {
        const parsed = JSON.parse(rawAppearance) as Partial<UserPreferences>;
        if (parsed && typeof parsed === 'object') {
          if (parsed.accent !== undefined) accent.value = normalizeAccent(parsed.accent);
          if (parsed.uiFontScale !== undefined) {
            uiFontScale.value = normalizeUiFontScale(parsed.uiFontScale);
          }
          if (parsed.density !== undefined) density.value = normalizeDensity(parsed.density);
          if (typeof parsed.reducedMotion === 'boolean') {
            reducedMotion.value = parsed.reducedMotion;
          }
          if (typeof parsed.highContrast === 'boolean') {
            highContrast.value = parsed.highContrast;
          }
          if (parsed.terminalTheme !== undefined) {
            terminalTheme.value = normalizeTerminalTheme(parsed.terminalTheme);
          }
          hasStoredAppearance = true;
        }
      }
    } catch {
      // Ignore storage read errors
    }

    try {
      const prefs = await getIpcClient().preferencesGet();
      if (!hasStoredTheme) {
        theme.value = prefs.theme;
      }
      if (!hasStoredAppearance) {
        if (prefs.accent !== undefined) accent.value = normalizeAccent(prefs.accent);
        if (prefs.uiFontScale !== undefined) {
          uiFontScale.value = normalizeUiFontScale(prefs.uiFontScale);
        }
        if (prefs.density !== undefined) density.value = normalizeDensity(prefs.density);
        if (typeof prefs.reducedMotion === 'boolean') reducedMotion.value = prefs.reducedMotion;
        if (typeof prefs.highContrast === 'boolean') highContrast.value = prefs.highContrast;
        if (prefs.terminalTheme !== undefined) {
          terminalTheme.value = normalizeTerminalTheme(prefs.terminalTheme);
        }
      }
      metricsIntervalSeconds.value = prefs.metricsIntervalSeconds;
      if (typeof prefs.metricsTimelineMinutes === 'number') {
        metricsTimelineMinutes.value = normalizeTimelineMinutes(prefs.metricsTimelineMinutes);
      }
      logTailCap.value = prefs.logTailCap;
      terminalFontSize.value = normalizeTerminalFontSize(prefs.terminalFontSize);
      if (typeof prefs.reconnectOnStartup === 'boolean') {
        reconnectOnStartup.value = prefs.reconnectOnStartup;
      }
      if (typeof prefs.backgroundContainerStats === 'boolean') {
        backgroundContainerStats.value = prefs.backgroundContainerStats;
      }
      if (prefs.lastSelectedServerId !== undefined) {
        lastSelectedServerId.value = prefs.lastSelectedServerId || null;
      }
      if (Array.isArray(prefs.lastConnectedServerIds)) {
        lastConnectedServerIds.value = [...new Set(prefs.lastConnectedServerIds.filter(Boolean))];
      }
      if (typeof prefs.eventsRetentionDays === 'number') {
        eventsRetentionDays.value = normalizeRetentionDays(prefs.eventsRetentionDays);
      }
      if (typeof prefs.logsRetentionDays === 'number') {
        logsRetentionDays.value = normalizeRetentionDays(prefs.logsRetentionDays);
      }
    } catch {
      // Keep defaults if IPC fails during bootstrap
    }

    applyThemeToDom();
    initialized.value = true;
  }

  async function updatePreferences(partial: Partial<UserPreferences>) {
    let nextPartial = partial;
    if (partial.theme !== undefined) theme.value = partial.theme;
    if (partial.accent !== undefined) {
      const normalized = normalizeAccent(partial.accent);
      accent.value = normalized;
      nextPartial = { ...nextPartial, accent: normalized };
    }
    if (partial.uiFontScale !== undefined) {
      const normalized = normalizeUiFontScale(partial.uiFontScale);
      uiFontScale.value = normalized;
      nextPartial = { ...nextPartial, uiFontScale: normalized };
    }
    if (partial.density !== undefined) {
      const normalized = normalizeDensity(partial.density);
      density.value = normalized;
      nextPartial = { ...nextPartial, density: normalized };
    }
    if (partial.reducedMotion !== undefined) {
      reducedMotion.value = Boolean(partial.reducedMotion);
      nextPartial = { ...nextPartial, reducedMotion: reducedMotion.value };
    }
    if (partial.highContrast !== undefined) {
      highContrast.value = Boolean(partial.highContrast);
      nextPartial = { ...nextPartial, highContrast: highContrast.value };
    }
    if (partial.terminalTheme !== undefined) {
      const normalized = normalizeTerminalTheme(partial.terminalTheme);
      terminalTheme.value = normalized;
      nextPartial = { ...nextPartial, terminalTheme: normalized };
    }
    if (partial.metricsIntervalSeconds !== undefined) {
      metricsIntervalSeconds.value = partial.metricsIntervalSeconds;
    }
    if (partial.metricsTimelineMinutes !== undefined) {
      const normalized = normalizeTimelineMinutes(partial.metricsTimelineMinutes);
      metricsTimelineMinutes.value = normalized;
      nextPartial = { ...nextPartial, metricsTimelineMinutes: normalized };
    }
    if (partial.logTailCap !== undefined) logTailCap.value = partial.logTailCap;
    if (partial.terminalFontSize !== undefined) {
      const normalized = normalizeTerminalFontSize(partial.terminalFontSize);
      terminalFontSize.value = normalized;
      nextPartial = { ...nextPartial, terminalFontSize: normalized };
    }
    if (partial.reconnectOnStartup !== undefined) {
      reconnectOnStartup.value = Boolean(partial.reconnectOnStartup);
      nextPartial = { ...nextPartial, reconnectOnStartup: reconnectOnStartup.value };
    }
    if (partial.backgroundContainerStats !== undefined) {
      backgroundContainerStats.value = Boolean(partial.backgroundContainerStats);
      nextPartial = {
        ...nextPartial,
        backgroundContainerStats: backgroundContainerStats.value,
      };
    }
    if (partial.lastSelectedServerId !== undefined) {
      const nextSelected = partial.lastSelectedServerId || null;
      lastSelectedServerId.value = nextSelected;
      nextPartial = { ...nextPartial, lastSelectedServerId: nextSelected ?? '' };
    }
    if (partial.lastConnectedServerIds !== undefined) {
      const deduped = [...new Set(partial.lastConnectedServerIds.filter(Boolean))];
      lastConnectedServerIds.value = deduped;
      nextPartial = { ...nextPartial, lastConnectedServerIds: deduped };
    }
    if (partial.eventsRetentionDays !== undefined) {
      const normalized = normalizeRetentionDays(partial.eventsRetentionDays);
      eventsRetentionDays.value = normalized;
      nextPartial = { ...nextPartial, eventsRetentionDays: normalized };
    }
    if (partial.logsRetentionDays !== undefined) {
      const normalized = normalizeRetentionDays(partial.logsRetentionDays);
      logsRetentionDays.value = normalized;
      nextPartial = { ...nextPartial, logsRetentionDays: normalized };
    }
    applyThemeToDom();
    await getIpcClient().preferencesSet(nextPartial);
  }

  async function setTheme(next: ThemePreference) {
    await updatePreferences({ theme: next });
  }

  async function stepUiFontScale(delta: -1 | 1) {
    const idx = UI_FONT_SCALE_STEPS.indexOf(uiFontScale.value);
    const currentIdx = idx === -1 ? UI_FONT_SCALE_STEPS.indexOf(DEFAULT_UI_FONT_SCALE) : idx;
    const nextIdx = Math.max(0, Math.min(UI_FONT_SCALE_STEPS.length - 1, currentIdx + delta));
    const nextScale = UI_FONT_SCALE_STEPS[nextIdx]!;
    if (nextScale !== uiFontScale.value) {
      await updatePreferences({ uiFontScale: nextScale });
    }
  }

  async function resetUiFontScale() {
    if (uiFontScale.value !== DEFAULT_UI_FONT_SCALE) {
      await updatePreferences({ uiFontScale: DEFAULT_UI_FONT_SCALE });
    }
  }

  return {
    theme,
    resolvedTheme,
    accent,
    uiFontScale,
    density,
    reducedMotion,
    effectiveReducedMotion,
    highContrast,
    terminalTheme,
    metricsIntervalSeconds,
    metricsTimelineMinutes,
    logTailCap,
    terminalFontSize,
    reconnectOnStartup,
    backgroundContainerStats,
    lastSelectedServerId,
    lastConnectedServerIds,
    eventsRetentionDays,
    logsRetentionDays,
    initialized,
    initPreferences,
    updatePreferences,
    setTheme,
    stepUiFontScale,
    resetUiFontScale,
    applyThemeToDom,
  };
});
