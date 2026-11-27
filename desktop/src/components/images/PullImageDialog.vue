<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { Download, Loader2 } from 'lucide-vue-next';
import Button from '@/components/ui/Button.vue';
import Dialog from '@/components/ui/Dialog.vue';
import ErrorBanner from '@/components/ui/ErrorBanner.vue';
import InfoDisclosure from '@/components/ui/InfoDisclosure.vue';
import Input from '@/components/ui/Input.vue';
import type { ImagePullState } from '@/composables/useImages';
import { formatBytes } from '@/utils/formatters';

const props = defineProps<{
  open: boolean;
  pullState: ImagePullState;
}>();

const emit = defineEmits<{
  'update:open': [value: boolean];
  pull: [reference: string];
  cancel: [];
}>();

const reference = ref('');
const fieldLabelClass = 'text-3xs font-semibold uppercase tracking-widest text-fg-subtle';

watch(
  () => props.open,
  (isOpen) => {
    if (isOpen) {
      reference.value = '';
    }
  },
);

const canSubmit = computed(() => reference.value.trim().length > 0 && !props.pullState.active);

const showProgress = computed(
  () => props.pullState.active || props.pullState.done || Boolean(props.pullState.status),
);

const progressValue = computed<number | undefined>(() => {
  if (props.pullState.done) return 100;
  if (props.pullState.error) return props.pullState.total > 0 ? props.pullState.percent : 0;
  return props.pullState.total > 0 ? props.pullState.percent : undefined;
});

function handleSubmit() {
  if (!canSubmit.value) return;
  emit('pull', reference.value.trim());
}

function handleCancel() {
  if (props.pullState.active) {
    emit('cancel');
  }
  emit('update:open', false);
}
</script>

<template>
  <Dialog
    :open="props.open"
    title="Pull Image"
    description="Download an image from a container registry onto the remote host."
    @update:open="
      (next) => {
        if (!next && props.pullState.active) emit('cancel');
        emit('update:open', next);
      }
    "
  >
    <form id="pull-image-form" novalidate class="space-y-4" @submit.prevent="handleSubmit">
      <div class="space-y-1.5">
        <div class="flex items-center gap-1.5">
          <label for="pull-image-ref" :class="fieldLabelClass">Image Reference</label>
          <InfoDisclosure
            label="About image references"
            short-text="Specify registry/repository:tag. Omitting the tag defaults to :latest."
            long-text="Examples: redis:7-alpine, ghcr.io/acme/api-gateway:1.18.4, or postgres:16.4-alpine. Private registries use the Docker daemon's configured credentials on the host."
          />
        </div>
        <Input
          id="pull-image-ref"
          v-model="reference"
          placeholder="redis:7-alpine"
          class="font-mono text-meta"
          :disabled="props.pullState.active"
          :invalid="Boolean(props.pullState.error)"
          required
        />
      </div>

      <div
        v-if="showProgress"
        class="space-y-2 rounded-control border border-border bg-surface-muted/60 p-3"
        aria-live="polite"
      >
        <div class="flex items-center justify-between gap-2 text-2xs">
          <span class="truncate font-medium text-fg">{{ props.pullState.status }}</span>
          <span class="shrink-0 font-mono text-fg-muted tabular-nums">
            {{ props.pullState.percent }}%
          </span>
        </div>

        <progress
          class="dv-progress block h-2 w-full"
          :value="progressValue"
          max="100"
          aria-label="Image pull progress"
        />

        <div class="flex items-center justify-between gap-2 font-mono text-3xs text-fg-subtle">
          <span class="truncate">{{ props.pullState.layerId || props.pullState.reference }}</span>
          <span v-if="props.pullState.total > 0" class="shrink-0 tabular-nums">
            {{ formatBytes(props.pullState.current) }} / {{ formatBytes(props.pullState.total) }}
          </span>
        </div>
      </div>

      <ErrorBanner v-if="props.pullState.error" :error="props.pullState.error" />
    </form>

    <template #footer>
      <Button variant="outline" @click="handleCancel">
        {{ props.pullState.active ? 'Cancel Pull' : 'Cancel' }}
      </Button>
      <Button type="submit" form="pull-image-form" :disabled="!canSubmit">
        <Loader2
          v-if="props.pullState.active"
          class="h-3.5 w-3.5 animate-spin"
          aria-hidden="true"
        />
        <Download v-else class="h-3.5 w-3.5" aria-hidden="true" />
        {{ props.pullState.active ? 'Pulling...' : 'Pull' }}
      </Button>
    </template>
  </Dialog>
</template>
