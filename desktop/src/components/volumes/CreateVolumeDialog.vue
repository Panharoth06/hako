<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import Button from '@/components/ui/Button.vue';
import Dialog from '@/components/ui/Dialog.vue';
import ErrorBanner from '@/components/ui/ErrorBanner.vue';
import Input from '@/components/ui/Input.vue';
import Select from '@/components/ui/Select.vue';
import type { AppError, VolumeCreateConfig } from '@/types/ipc';

const props = defineProps<{
  open: boolean;
  submitting?: boolean;
  error?: AppError | null;
}>();

const emit = defineEmits<{
  'update:open': [value: boolean];
  confirm: [config: VolumeCreateConfig];
}>();

const name = ref('');
const driver = ref('local');
const localError = ref<AppError | null>(null);

const driverOptions = [
  { value: 'local', label: 'local', description: 'Host-managed persistent filesystem' },
  { value: 'nfs', label: 'nfs', description: 'Network File System volume plugin' },
];

const fieldLabelClass = 'text-3xs font-semibold uppercase tracking-widest text-fg-subtle';

watch(
  () => props.open,
  (isOpen) => {
    if (isOpen) {
      name.value = '';
      driver.value = 'local';
      localError.value = null;
    }
  },
);

const displayError = computed(() => localError.value ?? props.error ?? null);

function handleSubmit() {
  localError.value = null;
  const trimmed = name.value.trim();
  if (!trimmed || !/^[a-zA-Z0-9][a-zA-Z0-9_.-]*$/.test(trimmed)) {
    localError.value = {
      code: 'INVALID_REQUEST',
      message:
        'Volume name must start with an alphanumeric character and use only letters, numbers, ".", "_", or "-".',
      retryable: false,
    };
    return;
  }
  emit('confirm', {
    name: trimmed,
    driver: driver.value || 'local',
  });
}
</script>

<template>
  <Dialog
    :open="props.open"
    title="Create Volume"
    description="Create a named Docker volume that persists independently of container lifecycles."
    @update:open="emit('update:open', $event)"
  >
    <form id="create-volume-form" novalidate class="space-y-4" @submit.prevent="handleSubmit">
      <div class="space-y-1.5">
        <label for="volume-name-input" :class="fieldLabelClass">Volume Name</label>
        <Input
          id="volume-name-input"
          v-model="name"
          placeholder="postgres-staging-data"
          class="font-mono text-meta"
          :invalid="Boolean(displayError)"
          required
        />
      </div>

      <div class="space-y-1.5">
        <label for="volume-driver-select" :class="fieldLabelClass">Driver</label>
        <Select
          id="volume-driver-select"
          v-model="driver"
          :options="driverOptions"
          aria-label="Volume driver"
        />
      </div>

      <ErrorBanner v-if="displayError" :error="displayError" />
    </form>

    <template #footer>
      <Button variant="outline" @click="emit('update:open', false)">Cancel</Button>
      <Button type="submit" form="create-volume-form" :disabled="props.submitting">
        {{ props.submitting ? 'Creating...' : 'Create Volume' }}
      </Button>
    </template>
  </Dialog>
</template>
