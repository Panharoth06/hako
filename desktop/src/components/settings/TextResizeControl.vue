<script setup lang="ts">
import { computed } from 'vue';
import SteppedResizeSlider, {
  type ResizeStepOption,
} from '@/components/settings/SteppedResizeSlider.vue';
import Badge from '@/components/ui/Badge.vue';
import Button from '@/components/ui/Button.vue';
import InfoDisclosure from '@/components/ui/InfoDisclosure.vue';
import StatusDot from '@/components/ui/StatusDot.vue';
import { usePlatformShortcuts } from '@/composables/usePlatformShortcuts';
import {
  DEFAULT_UI_FONT_SCALE,
  UI_FONT_SCALE_STEPS,
  normalizeUiFontScale,
  type UiFontScaleStep,
} from '@/stores/preferences';

const props = withDefaults(
  defineProps<{
    modelValue: UiFontScaleStep;
    steps?: readonly UiFontScaleStep[];
  }>(),
  {
    steps: () => UI_FONT_SCALE_STEPS,
  },
);

const emit = defineEmits<{
  'update:modelValue': [value: UiFontScaleStep];
}>();

const { formatShortcut } = usePlatformShortcuts();

const stepOptions = computed<ResizeStepOption[]>(() =>
  props.steps.map((stepValue) => ({
    value: stepValue,
    label: `${stepValue}%`,
  })),
);

const computedBodyPx = computed(() => Math.round(13 * (props.modelValue / 100) * 10) / 10);
const isDefault = computed(() => props.modelValue === DEFAULT_UI_FONT_SCALE);

const shortcutHint = computed(
  () => `${formatShortcut('-')} / ${formatShortcut('+')} / ${formatShortcut('0')}`,
);

function onStepUpdate(val: number) {
  emit('update:modelValue', normalizeUiFontScale(val));
}

function resetScale() {
  if (!isDefault.value) {
    emit('update:modelValue', DEFAULT_UI_FONT_SCALE);
  }
}
</script>

<template>
  <div class="space-y-4">
    <div class="flex flex-wrap items-start justify-between gap-3">
      <div>
        <div class="flex items-center gap-2">
          <h2 class="text-section font-semibold text-fg">Interface Text Size</h2>
          <InfoDisclosure
            label="About interface text size"
            short-text="Scales UI labels, tables, and logs proportionally without changing sidebar or header geometry."
          />
        </div>
        <p class="mt-0.5 text-2xs text-fg-muted">
          Adjust reading scale across tables, inspectors, and logs.
          <span class="ml-1.5 hidden font-mono text-3xs text-fg-subtle sm:inline">
            Shortcuts: {{ shortcutHint }}
          </span>
        </p>
      </div>

      <div class="flex items-center gap-2">
        <span
          class="inline-flex items-center rounded-badge border border-border bg-surface-muted px-2 py-0.5 font-mono text-2xs font-medium text-fg tabular-nums"
        >
          {{ props.modelValue }}% · {{ computedBodyPx }}px
        </span>
        <Button
          v-if="!isDefault"
          variant="outline"
          size="xs"
          aria-label="Reset interface text size"
          @click="resetScale"
        >
          Reset
        </Button>
      </div>
    </div>

    <SteppedResizeSlider
      :model-value="props.modelValue"
      :steps="stepOptions"
      slider-aria-label="Interface text size"
      decrease-aria-label="Decrease text size"
      increase-aria-label="Increase text size"
      @update:model-value="onStepUpdate"
    />

    <div
      class="rounded-control border border-border bg-canvas p-3.5"
      :style="{ '--dv-font-scale': String(props.modelValue / 100) }"
      data-testid="text-resize-preview"
    >
      <div class="flex items-center justify-between gap-2 border-b border-border pb-2">
        <span class="text-3xs font-semibold uppercase tracking-widest text-fg-subtle">
          Live Preview
        </span>
        <span class="font-mono text-3xs text-fg-subtle tabular-nums">
          Inter {{ computedBodyPx }}px
        </span>
      </div>

      <div class="mt-2.5 flex flex-wrap items-center justify-between gap-2">
        <div class="flex items-center gap-2">
          <StatusDot tone="success" />
          <span class="text-body font-medium text-fg">api-gateway</span>
          <Badge variant="success">healthy</Badge>
        </div>
        <span class="font-mono text-2xs text-fg-muted tabular-nums"> 18.6% CPU · 642.0 MiB </span>
      </div>

      <div class="mt-2 flex items-baseline gap-2 font-mono text-xs text-fg-muted">
        <span class="shrink-0 text-2xs text-fg-subtle">11:30:18</span>
        <span class="shrink-0 rounded bg-surface-muted px-1 text-3xs uppercase text-fg-subtle">
          stdout
        </span>
        <span class="truncate text-fg">Listening on tcp://0.0.0.0:8080</span>
      </div>
    </div>
  </div>
</template>
