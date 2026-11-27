<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import Button from '@/components/ui/Button.vue';
import Checkbox from '@/components/ui/Checkbox.vue';
import Dialog from '@/components/ui/Dialog.vue';
import ErrorBanner from '@/components/ui/ErrorBanner.vue';
import InfoDisclosure from '@/components/ui/InfoDisclosure.vue';
import Input from '@/components/ui/Input.vue';
import Select from '@/components/ui/Select.vue';
import type { AppError, NetworkCreateConfig } from '@/types/ipc';

const props = defineProps<{
  open: boolean;
  submitting?: boolean;
  error?: AppError | null;
}>();

const emit = defineEmits<{
  'update:open': [value: boolean];
  confirm: [config: NetworkCreateConfig];
}>();

const name = ref('');
const driver = ref<'bridge' | 'overlay' | 'macvlan'>('bridge');
const subnet = ref('');
const gateway = ref('');
const internal = ref(false);
const localError = ref<AppError | null>(null);

const driverOptions = [
  { value: 'bridge', label: 'bridge', description: 'Isolated host bridge with automatic DNS' },
  { value: 'overlay', label: 'overlay', description: 'Multi-host Swarm overlay network' },
  { value: 'macvlan', label: 'macvlan', description: 'Assign host MAC addresses on LAN' },
];

const fieldLabelClass = 'text-3xs font-semibold uppercase tracking-widest text-fg-subtle';

watch(
  () => props.open,
  (isOpen) => {
    if (isOpen) {
      name.value = '';
      driver.value = 'bridge';
      subnet.value = '';
      gateway.value = '';
      internal.value = false;
      localError.value = null;
    }
  },
);

const displayError = computed(() => localError.value ?? props.error ?? null);

function onDriverChange(val: string) {
  if (val === 'bridge' || val === 'overlay' || val === 'macvlan') {
    driver.value = val;
  }
}

function handleSubmit() {
  localError.value = null;
  const trimmedName = name.value.trim();
  if (!trimmedName || !/^[a-zA-Z0-9][a-zA-Z0-9_.-]*$/.test(trimmedName)) {
    localError.value = {
      code: 'INVALID_REQUEST',
      message:
        'Network name must start with an alphanumeric character and use only letters, numbers, ".", "_", or "-".',
      retryable: false,
    };
    return;
  }

  emit('confirm', {
    name: trimmedName,
    driver: driver.value,
    subnet: subnet.value.trim() || undefined,
    gateway: gateway.value.trim() || undefined,
    internal: internal.value,
  });
}
</script>

<template>
  <Dialog
    :open="props.open"
    title="Create Network"
    description="Create a user-defined Docker network with automatic container-name DNS."
    @update:open="emit('update:open', $event)"
  >
    <form id="create-network-form" novalidate class="space-y-4" @submit.prevent="handleSubmit">
      <div class="space-y-1.5">
        <label for="network-name-input" :class="fieldLabelClass">Network Name</label>
        <Input
          id="network-name-input"
          v-model="name"
          placeholder="app-internal"
          class="font-mono text-meta"
          :invalid="Boolean(displayError)"
          required
        />
      </div>

      <div class="space-y-1.5">
        <div class="flex items-center gap-1.5">
          <label for="network-driver-select" :class="fieldLabelClass">Driver</label>
          <InfoDisclosure
            label="About network drivers"
            short-text="User-defined bridge networks provide built-in DNS so containers resolve each other by name."
            long-text="Use bridge for single-host container communication, overlay for multi-node Swarm clusters, or macvlan to expose containers directly on your physical VLAN."
          />
        </div>
        <Select
          id="network-driver-select"
          :model-value="driver"
          :options="driverOptions"
          aria-label="Network driver"
          @update:model-value="onDriverChange"
        />
      </div>

      <div class="grid grid-cols-2 gap-3">
        <div class="space-y-1.5">
          <label for="network-subnet-input" :class="fieldLabelClass">Subnet (Optional)</label>
          <Input
            id="network-subnet-input"
            v-model="subnet"
            placeholder="172.28.0.0/16"
            class="font-mono text-meta"
          />
        </div>
        <div class="space-y-1.5">
          <label for="network-gateway-input" :class="fieldLabelClass">Gateway (Optional)</label>
          <Input
            id="network-gateway-input"
            v-model="gateway"
            placeholder="172.28.0.1"
            class="font-mono text-meta"
          />
        </div>
      </div>

      <div
        class="flex items-center gap-2.5 rounded-control border border-border bg-surface-muted/60 px-3 py-2.5"
      >
        <Checkbox id="network-internal-checkbox" v-model="internal" />
        <label for="network-internal-checkbox" class="cursor-pointer text-meta text-fg-muted">
          Internal only — restrict external outbound internet access
        </label>
      </div>

      <ErrorBanner v-if="displayError" :error="displayError" />
    </form>

    <template #footer>
      <Button variant="outline" @click="emit('update:open', false)">Cancel</Button>
      <Button type="submit" form="create-network-form" :disabled="props.submitting">
        {{ props.submitting ? 'Creating...' : 'Create Network' }}
      </Button>
    </template>
  </Dialog>
</template>
