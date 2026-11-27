<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { Check, Download, RefreshCw, RotateCw } from 'lucide-vue-next';
import { RadioGroupIndicator, RadioGroupItem, RadioGroupRoot } from 'reka-ui';
import SteppedResizeSlider, {
  type ResizeStepOption,
} from '@/components/settings/SteppedResizeSlider.vue';
import TextResizeControl from '@/components/settings/TextResizeControl.vue';
import Badge from '@/components/ui/Badge.vue';
import BrandMark from '@/components/ui/BrandMark.vue';
import Button from '@/components/ui/Button.vue';
import InfoDisclosure from '@/components/ui/InfoDisclosure.vue';
import PageHeader from '@/components/ui/PageHeader.vue';
import SegmentedControl, { type SegmentedOption } from '@/components/ui/SegmentedControl.vue';
import Select, { type SelectOption } from '@/components/ui/Select.vue';
import Switch from '@/components/ui/Switch.vue';
import Tabs from '@/components/ui/Tabs.vue';
import TabsContent from '@/components/ui/TabsContent.vue';
import TabsList from '@/components/ui/TabsList.vue';
import TabsTrigger from '@/components/ui/TabsTrigger.vue';
import ThemePreview from '@/components/ui/ThemePreview.vue';
import { useAppUpdater } from '@/composables/useAppUpdater';
import CertificatesTab from '@/features/settings/CertificatesTab.vue';
import StorageTab from '@/features/settings/StorageTab.vue';
import { getXtermThemePalette } from '@/lib/themeTokens';
import {
  ACCENT_OPTIONS,
  DEFAULT_TERMINAL_FONT_SIZE,
  DENSITY_OPTIONS,
  MONITORING_TIMELINE_OPTIONS,
  RETENTION_DAY_OPTIONS,
  TERMINAL_FONT_SIZE_MAX,
  TERMINAL_FONT_SIZE_MIN,
  TERMINAL_THEME_OPTIONS,
  normalizeAccent,
  normalizeDensity,
  normalizeRetentionDays,
  normalizeTerminalFontSize,
  normalizeTerminalTheme,
  normalizeTimelineMinutes,
  usePreferencesStore,
  type UiFontScaleStep,
} from '@/stores/preferences';
import type { ThemePreference } from '@/types/ipc';

const preferencesStore = usePreferencesStore();
const activeTab = ref<'general' | 'appearance' | 'storage' | 'security' | 'about'>('general');

const {
  status: updateStatus,
  currentVersion,
  availableVersion,
  releaseNotes,
  errorMessage: updateErrorMessage,
  progressPercent,
  isSupported: isUpdaterSupported,
  loadCurrentVersion,
  checkForUpdates,
  installUpdateAndRelaunch,
} = useAppUpdater();

onMounted(() => {
  void loadCurrentVersion();
});

const intervalOptions: SelectOption[] = [
  { value: '1', label: '1 second' },
  { value: '2', label: '2 seconds' },
  { value: '5', label: '5 seconds' },
  { value: '10', label: '10 seconds' },
];

const timelineOptions: SelectOption[] = MONITORING_TIMELINE_OPTIONS.map((minutes) => ({
  value: String(minutes),
  label: minutes >= 60 ? `${minutes / 60} hour` : minutes === 1 ? '1 minute' : `${minutes} minutes`,
}));

const retentionOptions: SelectOption[] = RETENTION_DAY_OPTIONS.map((days) => ({
  value: String(days),
  label: days === 1 ? '1 day' : days === 7 ? '1 week' : days === 14 ? '2 weeks' : `${days} days`,
}));

const logTailOptions: SelectOption[] = [
  { value: '500', label: '500 lines' },
  { value: '2000', label: '2,000 lines' },
  { value: '5000', label: '5,000 lines' },
];

const themeOptions: Array<{ value: ThemePreference; label: string }> = [
  { value: 'system', label: 'System' },
  { value: 'light', label: 'Light' },
  { value: 'dark', label: 'Dark' },
];

const densitySegmentedOptions: SegmentedOption[] = DENSITY_OPTIONS.map((opt) => ({
  value: opt.value,
  label: opt.label,
}));

const terminalThemeSegmentedOptions: SegmentedOption[] = TERMINAL_THEME_OPTIONS.map((opt) => ({
  value: opt.value,
  label: opt.label,
}));

const terminalFontStepOptions: ResizeStepOption[] = Array.from(
  { length: TERMINAL_FONT_SIZE_MAX - TERMINAL_FONT_SIZE_MIN + 1 },
  (_, idx) => {
    const px = TERMINAL_FONT_SIZE_MIN + idx;
    return { value: px, label: `${px}px` };
  },
);

const isDefaultTerminalFontSize = computed(
  () => preferencesStore.terminalFontSize === DEFAULT_TERMINAL_FONT_SIZE,
);

function resetTerminalFontSize() {
  if (!isDefaultTerminalFontSize.value) {
    void preferencesStore.updatePreferences({ terminalFontSize: DEFAULT_TERMINAL_FONT_SIZE });
  }
}

const intervalValue = computed({
  get: () => String(preferencesStore.metricsIntervalSeconds),
  set: (val: string) => {
    void preferencesStore.updatePreferences({ metricsIntervalSeconds: Number(val) });
  },
});

const timelineValue = computed({
  get: () => String(preferencesStore.metricsTimelineMinutes),
  set: (val: string) => {
    void preferencesStore.updatePreferences({
      metricsTimelineMinutes: normalizeTimelineMinutes(Number(val)),
    });
  },
});

const logTailValue = computed({
  get: () => String(preferencesStore.logTailCap),
  set: (val: string) => {
    void preferencesStore.updatePreferences({ logTailCap: Number(val) });
  },
});

const reconnectOnStartupValue = computed({
  get: () => preferencesStore.reconnectOnStartup,
  set: (val: boolean) => {
    void preferencesStore.updatePreferences({ reconnectOnStartup: val });
  },
});

const backgroundContainerStatsValue = computed({
  get: () => preferencesStore.backgroundContainerStats,
  set: (val: boolean) => {
    void preferencesStore.updatePreferences({ backgroundContainerStats: val });
  },
});

const eventsRetentionValue = computed({
  get: () => String(preferencesStore.eventsRetentionDays),
  set: (val: string) => {
    void preferencesStore.updatePreferences({
      eventsRetentionDays: normalizeRetentionDays(Number(val)),
    });
  },
});

const logsRetentionValue = computed({
  get: () => String(preferencesStore.logsRetentionDays),
  set: (val: string) => {
    void preferencesStore.updatePreferences({
      logsRetentionDays: normalizeRetentionDays(Number(val)),
    });
  },
});

const uiFontScaleValue = computed({
  get: () => preferencesStore.uiFontScale,
  set: (val: UiFontScaleStep) => {
    void preferencesStore.updatePreferences({ uiFontScale: val });
  },
});

const terminalFontValue = computed({
  get: () => preferencesStore.terminalFontSize,
  set: (val: number) => {
    void preferencesStore.updatePreferences({
      terminalFontSize: normalizeTerminalFontSize(val),
    });
  },
});

const densityValue = computed({
  get: () => preferencesStore.density,
  set: (val: string) => {
    void preferencesStore.updatePreferences({ density: normalizeDensity(val) });
  },
});

const terminalThemeValue = computed({
  get: () => preferencesStore.terminalTheme,
  set: (val: string) => {
    void preferencesStore.updatePreferences({ terminalTheme: normalizeTerminalTheme(val) });
  },
});

const reducedMotionValue = computed({
  get: () => preferencesStore.reducedMotion,
  set: (val: boolean) => {
    void preferencesStore.updatePreferences({ reducedMotion: val });
  },
});

const highContrastValue = computed({
  get: () => preferencesStore.highContrast,
  set: (val: boolean) => {
    void preferencesStore.updatePreferences({ highContrast: val });
  },
});

const themeValue = computed(() => preferencesStore.theme);
const accentValue = computed(() => preferencesStore.accent);

const terminalPreviewPalette = computed(() =>
  getXtermThemePalette(preferencesStore.resolvedTheme, preferencesStore.terminalTheme),
);

function onThemeChange(value: unknown) {
  if (value === 'light' || value === 'dark' || value === 'system') {
    void preferencesStore.setTheme(value);
  }
}

function onAccentChange(value: unknown) {
  if (typeof value === 'string') {
    void preferencesStore.updatePreferences({ accent: normalizeAccent(value) });
  }
}

const labelClass = 'text-body font-medium text-fg';
const descriptionClass = 'mt-0.5 text-2xs text-fg-muted';
</script>

<template>
  <div class="space-y-5">
    <PageHeader
      title="Settings"
      description="Configure telemetry defaults, theme appearance, typography, and pinned mTLS identities."
    />

    <Tabs v-model="activeTab" class="w-full">
      <TabsList aria-label="Settings sections">
        <TabsTrigger value="general">General</TabsTrigger>
        <TabsTrigger value="appearance">Appearance</TabsTrigger>
        <TabsTrigger value="storage">Storage &amp; Cache</TabsTrigger>
        <TabsTrigger value="security">Security &amp; Certificates</TabsTrigger>
        <TabsTrigger value="about">About</TabsTrigger>
      </TabsList>

      <TabsContent value="general">
        <div
          class="divide-y divide-border overflow-hidden rounded-card border border-border bg-surface"
        >
          <div class="flex flex-wrap items-center justify-between gap-4 px-4 py-3.5">
            <div class="min-w-0">
              <div class="flex items-center gap-2">
                <label for="pref-interval" :class="labelClass">Metrics Refresh Interval</label>
                <InfoDisclosure
                  label="About metrics refresh interval"
                  short-text="Controls how often host CPU and memory frames stream while Monitoring is open."
                />
              </div>
              <p :class="descriptionClass">Host telemetry cadence.</p>
            </div>
            <Select
              id="pref-interval"
              v-model="intervalValue"
              :options="intervalOptions"
              aria-label="Metrics Refresh Interval"
              class="w-44"
            />
          </div>

          <div class="flex flex-wrap items-center justify-between gap-4 px-4 py-3.5">
            <div class="min-w-0">
              <div class="flex items-center gap-2">
                <label for="pref-timeline" :class="labelClass">Monitoring Timeline Window</label>
                <InfoDisclosure
                  label="About monitoring timeline window"
                  short-text="Default time span displayed across host CPU, memory, network, and load charts."
                />
              </div>
              <p :class="descriptionClass">Rolling chart history window.</p>
            </div>
            <Select
              id="pref-timeline"
              v-model="timelineValue"
              :options="timelineOptions"
              aria-label="Monitoring Timeline Window"
              class="w-44"
            />
          </div>

          <div class="flex flex-wrap items-center justify-between gap-4 px-4 py-3.5">
            <div class="min-w-0">
              <div class="flex items-center gap-2">
                <label for="pref-log-cap" :class="labelClass">Log Tail Buffer Cap</label>
                <InfoDisclosure
                  label="About log tail buffer cap"
                  short-text="Maximum log lines retained per viewer ring buffer; older lines drop automatically."
                />
              </div>
              <p :class="descriptionClass">Retained lines per log viewer.</p>
            </div>
            <Select
              id="pref-log-cap"
              v-model="logTailValue"
              :options="logTailOptions"
              aria-label="Log Tail Buffer Cap"
              class="w-44"
            />
          </div>

          <div class="flex flex-wrap items-center justify-between gap-4 px-4 py-3.5">
            <div class="min-w-0">
              <div class="flex items-center gap-2">
                <label for="pref-reconnect" :class="labelClass">Reconnect on Launch</label>
                <InfoDisclosure
                  label="About reconnect on launch"
                  short-text="Restores your active server selection and reconnects all previously connected hosts when Hako opens."
                />
              </div>
              <p :class="descriptionClass">Reconnect last active hosts automatically at startup.</p>
            </div>
            <Switch
              id="pref-reconnect"
              v-model="reconnectOnStartupValue"
              aria-label="Reconnect on launch"
            />
          </div>

          <div class="flex flex-wrap items-center justify-between gap-4 px-4 py-3.5">
            <div class="min-w-0">
              <div class="flex items-center gap-2">
                <label for="pref-bg-stats" :class="labelClass">Background Container Stats</label>
                <InfoDisclosure
                  label="About background container stats"
                  short-text="Continuously collects CPU, memory, network, and block I/O across connected servers so container charts show live history immediately."
                />
              </div>
              <p :class="descriptionClass">
                Keep container statistics warm while browsing other pages.
              </p>
            </div>
            <Switch
              id="pref-bg-stats"
              v-model="backgroundContainerStatsValue"
              aria-label="Background container stats"
            />
          </div>

          <div class="flex flex-wrap items-center justify-between gap-4 px-4 py-3.5">
            <div class="min-w-0">
              <div class="flex items-center gap-2">
                <label for="pref-events-retention" :class="labelClass"
                  >Auto-Delete Events After</label
                >
                <InfoDisclosure
                  label="About event auto-delete retention"
                  short-text="Automatically deletes locally stored Docker events, connection records, and audit entries older than this window."
                />
              </div>
              <p :class="descriptionClass">Local retention period for Docker &amp; audit events.</p>
            </div>
            <Select
              id="pref-events-retention"
              v-model="eventsRetentionValue"
              :options="retentionOptions"
              aria-label="Auto-delete events after"
              class="w-44"
            />
          </div>

          <div class="flex flex-wrap items-center justify-between gap-4 px-4 py-3.5">
            <div class="min-w-0">
              <div class="flex items-center gap-2">
                <label for="pref-logs-retention" :class="labelClass">Auto-Delete Logs After</label>
                <InfoDisclosure
                  label="About log auto-delete retention"
                  short-text="Automatically deletes locally persisted container log lines older than this window."
                />
              </div>
              <p :class="descriptionClass">Local retention period for container logs.</p>
            </div>
            <Select
              id="pref-logs-retention"
              v-model="logsRetentionValue"
              :options="retentionOptions"
              aria-label="Auto-delete logs after"
              class="w-44"
            />
          </div>
        </div>
      </TabsContent>

      <TabsContent value="appearance">
        <div class="space-y-4">
          <div class="space-y-4 rounded-card border border-border bg-surface p-4">
            <div class="flex items-start justify-between gap-4">
              <div>
                <h2 class="text-section font-semibold text-fg">Theme &amp; Accent</h2>
                <p class="mt-0.5 text-2xs text-fg-muted">
                  Applies immediately across UI surfaces, charts, and interactive controls.
                </p>
              </div>
              <InfoDisclosure
                label="About theme preference"
                short-text="Matches your operating system by default, or stays fixed on light or dark."
              />
            </div>

            <RadioGroupRoot
              :model-value="themeValue"
              class="grid grid-cols-1 gap-3 sm:grid-cols-3"
              aria-label="Theme"
              @update:model-value="onThemeChange"
            >
              <RadioGroupItem
                v-for="option in themeOptions"
                :key="option.value"
                :value="option.value"
                class="group flex cursor-pointer flex-col rounded-panel border border-border bg-surface p-1.5 text-left transition-colors hover:border-border-strong data-[state=checked]:border-accent data-[state=checked]:bg-accent-soft/30"
              >
                <ThemePreview :mode="option.value" :accent="preferencesStore.accent" />
                <span class="mt-2 flex items-center justify-between px-0.5">
                  <span class="text-meta font-medium text-fg">{{ option.label }}</span>
                  <span
                    class="flex h-4 w-4 items-center justify-center rounded-full border border-border-strong text-accent-fg group-data-[state=checked]:border-accent group-data-[state=checked]:bg-accent"
                  >
                    <RadioGroupIndicator>
                      <Check class="h-3 w-3 stroke-[2.5]" aria-hidden="true" />
                    </RadioGroupIndicator>
                  </span>
                </span>
              </RadioGroupItem>
            </RadioGroupRoot>

            <div
              class="flex flex-wrap items-center justify-between gap-4 border-t border-border pt-3.5"
            >
              <div>
                <span :class="labelClass">Accent Swatch</span>
                <p :class="descriptionClass">Active highlight and focus tone.</p>
              </div>

              <RadioGroupRoot
                :model-value="accentValue"
                class="flex flex-wrap items-center gap-2"
                aria-label="Accent color"
                @update:model-value="onAccentChange"
              >
                <RadioGroupItem
                  v-for="opt in ACCENT_OPTIONS"
                  :key="opt.value"
                  :value="opt.value"
                  :aria-label="`Accent ${opt.label}`"
                  class="inline-flex cursor-pointer items-center gap-2 rounded-control border border-border bg-surface px-2.5 py-1.5 text-2xs font-medium text-fg-muted transition-colors hover:border-border-strong hover:text-fg data-[state=checked]:border-accent data-[state=checked]:bg-accent-soft/40 data-[state=checked]:text-fg"
                >
                  <span
                    class="h-3 w-3 rounded-full border border-border-strong"
                    :style="{
                      backgroundColor:
                        preferencesStore.resolvedTheme === 'dark'
                          ? opt.darkSwatch
                          : opt.lightSwatch,
                    }"
                    aria-hidden="true"
                  />
                  <span>{{ opt.label }}</span>
                </RadioGroupItem>
              </RadioGroupRoot>
            </div>
          </div>

          <div class="rounded-card border border-border bg-surface p-4">
            <TextResizeControl v-model="uiFontScaleValue" />
          </div>

          <div class="space-y-4 rounded-card border border-border bg-surface p-4">
            <div class="flex flex-wrap items-start justify-between gap-3">
              <div>
                <div class="flex items-center gap-2">
                  <h2 class="text-section font-semibold text-fg">Terminal Appearance</h2>
                  <InfoDisclosure
                    label="About terminal appearance"
                    short-text="Selects the 16-color ANSI palette and JetBrains Mono font size for container shells."
                  />
                </div>
                <p class="mt-0.5 text-2xs text-fg-muted">
                  ANSI color scheme and xterm.js font sizing.
                </p>
              </div>
              <div class="flex items-center gap-2">
                <span
                  class="inline-flex items-center rounded-badge border border-border bg-surface-muted px-2 py-0.5 font-mono text-2xs font-medium text-fg tabular-nums"
                >
                  {{ preferencesStore.terminalFontSize }} px
                </span>
                <Button
                  v-if="!isDefaultTerminalFontSize"
                  variant="outline"
                  size="xs"
                  aria-label="Reset terminal font size"
                  @click="resetTerminalFontSize"
                >
                  Reset
                </Button>
              </div>
            </div>

            <div class="flex flex-wrap items-center justify-between gap-3">
              <span :class="labelClass">Color Palette</span>
              <SegmentedControl
                v-model="terminalThemeValue"
                :options="terminalThemeSegmentedOptions"
                aria-label="Terminal color palette"
              />
            </div>

            <SteppedResizeSlider
              v-model="terminalFontValue"
              :steps="terminalFontStepOptions"
              slider-aria-label="Terminal font size"
              decrease-aria-label="Decrease terminal font size"
              increase-aria-label="Increase terminal font size"
            />

            <div
              class="overflow-hidden rounded-control border border-border p-3 font-mono leading-relaxed"
              :style="{
                backgroundColor: terminalPreviewPalette.background,
                color: terminalPreviewPalette.foreground,
                fontSize: `${preferencesStore.terminalFontSize}px`,
              }"
              data-testid="terminal-color-preview"
            >
              <div>
                <span :style="{ color: terminalPreviewPalette.green }">root</span>
                <span :style="{ color: terminalPreviewPalette.brightBlack }">:</span>
                <span :style="{ color: terminalPreviewPalette.blue }">/app</span>
                <span> # ls -la</span>
              </div>
              <div class="mt-1 flex flex-wrap gap-x-4 gap-y-0.5">
                <span :style="{ color: terminalPreviewPalette.brightBlue }">bin/</span>
                <span>config.yaml</span>
                <span :style="{ color: terminalPreviewPalette.brightGreen }">entrypoint.sh*</span>
                <span :style="{ color: terminalPreviewPalette.brightBlue }">logs/</span>
              </div>
              <div class="mt-1">
                <span :style="{ color: terminalPreviewPalette.cyan }">[OK]</span>
                <span> Listening · </span>
                <span :style="{ color: terminalPreviewPalette.yellow }">WARN</span>
                <span> slow query · </span>
                <span :style="{ color: terminalPreviewPalette.red }">ERR</span>
                <span> timeout</span>
              </div>
            </div>
          </div>

          <div
            class="divide-y divide-border overflow-hidden rounded-card border border-border bg-surface"
          >
            <div class="flex flex-wrap items-center justify-between gap-4 px-4 py-3.5">
              <div class="min-w-0">
                <span :class="labelClass">Interface Density</span>
                <p :class="descriptionClass">Adjusts table row height and vertical rhythm.</p>
              </div>
              <SegmentedControl
                v-model="densityValue"
                :options="densitySegmentedOptions"
                aria-label="Interface density"
              />
            </div>

            <div class="flex flex-wrap items-center justify-between gap-4 px-4 py-3.5">
              <div class="min-w-0">
                <label for="pref-reduced-motion" :class="labelClass">Reduce Motion</label>
                <p :class="descriptionClass">Disables UI transitions and live chart animations.</p>
              </div>
              <Switch
                id="pref-reduced-motion"
                v-model="reducedMotionValue"
                aria-label="Reduce motion"
              />
            </div>

            <div class="flex flex-wrap items-center justify-between gap-4 px-4 py-3.5">
              <div class="min-w-0">
                <label for="pref-high-contrast" :class="labelClass">High-Contrast Borders</label>
                <p :class="descriptionClass">
                  Strengthens hairline dividers and muted label legibility.
                </p>
              </div>
              <Switch
                id="pref-high-contrast"
                v-model="highContrastValue"
                aria-label="High-contrast borders"
              />
            </div>
          </div>
        </div>
      </TabsContent>

      <TabsContent value="storage">
        <StorageTab />
      </TabsContent>

      <TabsContent value="security">
        <CertificatesTab />
      </TabsContent>

      <TabsContent value="about">
        <div class="space-y-5 rounded-card border border-border bg-surface p-5">
          <div class="flex items-center gap-3">
            <div
              class="flex h-11 w-11 items-center justify-center rounded-control bg-surface-muted"
            >
              <BrandMark :size="28" label="Hako mark" />
            </div>
            <div>
              <h2 class="text-section font-semibold text-fg">Hako Desktop</h2>
              <p class="mt-0.5 font-mono text-2xs text-fg-muted">
                v{{ currentVersion }} · protocol hako.v1
              </p>
            </div>
          </div>

          <div class="border-t border-border pt-4">
            <div class="flex flex-wrap items-center justify-between gap-3">
              <div class="min-w-0">
                <div class="flex items-center gap-2">
                  <span :class="labelClass">Software Updates</span>
                  <Badge v-if="updateStatus === 'available'" variant="info">
                    v{{ availableVersion }} available
                  </Badge>
                  <Badge v-else-if="updateStatus === 'up-to-date'" variant="success">
                    Up to date
                  </Badge>
                  <Badge v-else-if="updateStatus === 'ready'" variant="success">
                    Ready to restart
                  </Badge>
                </div>
                <p class="mt-0.5 text-2xs text-fg-muted" aria-live="polite">
                  <template v-if="updateStatus === 'checking'">
                    Checking GitHub Releases for updates...
                  </template>
                  <template v-else-if="updateStatus === 'downloading'">
                    Downloading update
                    <span v-if="progressPercent !== null" class="font-mono">
                      ({{ progressPercent }}%)
                    </span>
                    ...
                  </template>
                  <template v-else-if="updateStatus === 'ready'">
                    Update downloaded and verified. Restart Hako to apply.
                  </template>
                  <template v-else-if="updateStatus === 'available'">
                    Hako v{{ availableVersion }} is ready to download and install.
                  </template>
                  <template v-else-if="updateStatus === 'error'">
                    {{ updateErrorMessage }}
                  </template>
                  <template v-else-if="updateStatus === 'up-to-date'">
                    You are running the latest version (v{{ currentVersion }}).
                  </template>
                  <template v-else-if="!isUpdaterSupported">
                    In-app updates are available in the native desktop app.
                  </template>
                  <template v-else>
                    Updates are signed and verified against GitHub Releases.
                  </template>
                </p>
              </div>

              <div class="flex items-center gap-2">
                <Button
                  v-if="
                    updateStatus === 'available' ||
                    updateStatus === 'downloading' ||
                    updateStatus === 'ready'
                  "
                  variant="default"
                  size="sm"
                  :disabled="updateStatus === 'downloading'"
                  @click="installUpdateAndRelaunch"
                >
                  <RotateCw
                    v-if="updateStatus === 'ready'"
                    class="h-3.5 w-3.5"
                    aria-hidden="true"
                  />
                  <Download v-else class="h-3.5 w-3.5" aria-hidden="true" />
                  {{
                    updateStatus === 'downloading'
                      ? 'Installing...'
                      : updateStatus === 'ready'
                        ? 'Restart to Apply'
                        : 'Install & Restart'
                  }}
                </Button>
                <Button
                  variant="outline"
                  size="sm"
                  :disabled="updateStatus === 'checking' || updateStatus === 'downloading'"
                  @click="checkForUpdates()"
                >
                  <RefreshCw
                    class="h-3.5 w-3.5"
                    :class="{ 'animate-spin': updateStatus === 'checking' }"
                    aria-hidden="true"
                  />
                  Check for Updates
                </Button>
              </div>
            </div>

            <pre
              v-if="
                releaseNotes && (updateStatus === 'available' || updateStatus === 'downloading')
              "
              class="mt-3 max-h-40 overflow-y-auto whitespace-pre-wrap rounded-control border border-border bg-surface-muted p-3 font-mono text-2xs text-fg-muted"
              >{{ releaseNotes }}</pre>
          </div>

          <dl class="grid grid-cols-1 gap-4 border-t border-border pt-4 sm:grid-cols-2">
            <div>
              <dt class="text-3xs font-semibold uppercase tracking-widest text-fg-subtle">
                Transport Modes
              </dt>
              <dd class="mt-1 text-2xs font-medium text-fg">
                SSH Auto-Bootstrap (--stdio) & Direct mTLS
              </dd>
            </div>
            <div>
              <dt class="text-3xs font-semibold uppercase tracking-widest text-fg-subtle">
                Architecture
              </dt>
              <dd class="mt-1 text-2xs font-medium text-fg">
                Tauri 2 · Vue 3 · Rust Core · Go Agent
              </dd>
            </div>
          </dl>
        </div>
      </TabsContent>
    </Tabs>
  </div>
</template>
