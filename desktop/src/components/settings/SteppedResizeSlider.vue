<script setup lang="ts">
import { computed } from 'vue';
import Slider from '@/components/ui/Slider.vue';
import { cn } from '@/lib/utils';

export interface ResizeStepOption {
  value: number;
  label: string;
}

const THUMB_WIDTH_PX = 16;

const props = defineProps<{
  modelValue: number;
  steps: readonly ResizeStepOption[];
  sliderAriaLabel: string;
  decreaseAriaLabel: string;
  increaseAriaLabel: string;
}>();

const emit = defineEmits<{
  'update:modelValue': [value: number];
}>();

const currentIndex = computed(() => {
  const exact = props.steps.findIndex((s) => s.value === props.modelValue);
  if (exact >= 0) return exact;
  let closestIdx = 0;
  let minDiff = Infinity;
  props.steps.forEach((step, idx) => {
    const diff = Math.abs(step.value - props.modelValue);
    if (diff < minDiff) {
      minDiff = diff;
      closestIdx = idx;
    }
  });
  return closestIdx;
});

const canDecrease = computed(() => currentIndex.value > 0);
const canIncrease = computed(() => currentIndex.value < props.steps.length - 1);

function selectIndex(idx: number) {
  const clamped = Math.max(0, Math.min(props.steps.length - 1, Math.round(idx)));
  const next = props.steps[clamped];
  if (next !== undefined && next.value !== props.modelValue) {
    emit('update:modelValue', next.value);
  }
}

function stepBy(delta: -1 | 1) {
  selectIndex(currentIndex.value + delta);
}

// Mirrors Reka UI SliderThumb contain alignment (thumb width 16px) so tick centers align exactly under the thumb
function tickLeft(idx: number): string {
  const maxIdx = props.steps.length - 1;
  if (maxIdx <= 0) return '50%';
  const ratio = idx / maxIdx;
  const offsetPx = THUMB_WIDTH_PX / 2 - ratio * THUMB_WIDTH_PX;
  return `calc(${ratio * 100}% + ${offsetPx}px)`;
}
</script>

<template>
  <div class="rounded-control border border-border bg-surface-muted/40 px-3.5 py-3">
    <div class="flex items-center gap-3">
      <button
        type="button"
        :disabled="!canDecrease"
        :aria-label="props.decreaseAriaLabel"
        class="inline-flex h-7 w-7 shrink-0 cursor-pointer items-center justify-center rounded-control border border-border bg-surface text-2xs font-semibold text-fg transition-colors hover:border-border-strong hover:bg-surface-muted disabled:pointer-events-none disabled:opacity-40"
        @click="stepBy(-1)"
      >
        A
      </button>

      <div class="min-w-0 flex-1">
        <Slider
          :model-value="currentIndex"
          :min="0"
          :max="Math.max(0, props.steps.length - 1)"
          :step="1"
          :aria-label="props.sliderAriaLabel"
          @update:model-value="selectIndex"
        />
      </div>

      <button
        type="button"
        :disabled="!canIncrease"
        :aria-label="props.increaseAriaLabel"
        class="inline-flex h-7 w-7 shrink-0 cursor-pointer items-center justify-center rounded-control border border-border bg-surface text-section font-semibold text-fg transition-colors hover:border-border-strong hover:bg-surface-muted disabled:pointer-events-none disabled:opacity-40"
        @click="stepBy(1)"
      >
        A
      </button>
    </div>

    <div class="mt-1.5 flex items-center gap-3">
      <span class="w-7 shrink-0" aria-hidden="true" />
      <div class="relative h-8 min-w-0 flex-1">
        <button
          v-for="(stepOption, idx) in props.steps"
          :key="stepOption.value"
          type="button"
          :style="{ left: tickLeft(idx) }"
          :aria-label="`Set ${props.sliderAriaLabel.toLowerCase()} to ${stepOption.label}`"
          :aria-pressed="props.modelValue === stepOption.value"
          :class="
            cn(
              'absolute top-0 flex -translate-x-1/2 cursor-pointer flex-col items-center gap-1 rounded-badge px-1.5 py-0.5 transition-colors hover:bg-surface',
              props.modelValue === stepOption.value ? 'text-fg' : 'text-fg-subtle',
            )
          "
          @click="selectIndex(idx)"
        >
          <span
            :class="
              cn(
                'h-1.5 w-1.5 rounded-full transition-colors',
                props.modelValue === stepOption.value ? 'bg-accent' : 'bg-border-strong',
              )
            "
            aria-hidden="true"
          />
          <span
            :class="
              cn(
                'whitespace-nowrap font-mono text-3xs tabular-nums',
                props.modelValue === stepOption.value && 'font-semibold text-fg',
              )
            "
          >
            {{ stepOption.label }}
          </span>
        </button>
      </div>
      <span class="w-7 shrink-0" aria-hidden="true" />
    </div>
  </div>
</template>
