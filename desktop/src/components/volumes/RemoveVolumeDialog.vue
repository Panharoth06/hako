<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { AlertTriangle, Trash2 } from 'lucide-vue-next';
import Button from '@/components/ui/Button.vue';
import Dialog from '@/components/ui/Dialog.vue';
import ErrorBanner from '@/components/ui/ErrorBanner.vue';
import Input from '@/components/ui/Input.vue';
import type { AppError, DockerVolume } from '@/types/ipc';

const props = defineProps<{
  open: boolean;
  volume: DockerVolume | null;
  submitting?: boolean;
  error?: AppError | null;
}>();

const emit = defineEmits<{
  'update:open': [value: boolean];
  confirm: [];
}>();

const confirmName = ref('');
const fieldLabelClass = 'text-3xs font-semibold uppercase tracking-widest text-fg-subtle';

watch(
  () => [props.open, props.volume?.name] as const,
  ([isOpen]) => {
    if (isOpen) {
      confirmName.value = '';
    }
  },
);

const isAttached = computed(() => (props.volume?.inUseBy.length ?? 0) > 0);
const nameMatches = computed(
  () => Boolean(props.volume) && confirmName.value === props.volume!.name,
);
const canRemove = computed(() => !isAttached.value && nameMatches.value && !props.submitting);
</script>

<template>
  <Dialog
    :open="props.open"
    title="Remove Volume"
    description="Permanent data loss — all files inside this volume will be irreversibly deleted."
    @update:open="emit('update:open', $event)"
  >
    <div v-if="props.volume" class="space-y-4 text-body text-fg">
      <div
        role="alert"
        class="flex items-start gap-2.5 rounded-control border border-danger-border bg-danger-soft px-3 py-2.5 text-meta text-danger"
      >
        <AlertTriangle class="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
        <p class="text-fg">
          Deleting <span class="font-mono font-semibold">{{ props.volume.name }}</span> causes
          <span class="font-semibold text-danger">permanent data loss</span>. Stored database files
          and uploads cannot be recovered.
        </p>
      </div>

      <div
        v-if="isAttached"
        class="rounded-control border border-warning-border bg-warning-soft px-3 py-2.5 text-meta text-fg"
      >
        <p class="font-medium text-warning">Volume is currently attached and protected</p>
        <p class="mt-1 text-2xs text-fg">
          Detach or remove these container(s) first:
          <span class="font-mono font-semibold">
            {{ props.volume.inUseBy.map((c) => c.name).join(', ') }}
          </span>
        </p>
      </div>

      <div v-else class="space-y-1.5">
        <label for="confirm-volume-name" :class="fieldLabelClass">
          Type
          <span class="font-mono normal-case tracking-normal text-fg">{{ props.volume.name }}</span>
          to confirm
        </label>
        <Input
          id="confirm-volume-name"
          v-model="confirmName"
          :placeholder="props.volume.name"
          aria-label="Confirm volume name"
          class="font-mono text-meta"
        />
      </div>

      <ErrorBanner v-if="props.error" :error="props.error" />
    </div>

    <template #footer>
      <Button variant="outline" @click="emit('update:open', false)">Cancel</Button>
      <Button variant="destructive" :disabled="!canRemove" @click="emit('confirm')">
        <Trash2 class="h-3.5 w-3.5" aria-hidden="true" />
        {{ props.submitting ? 'Removing...' : 'Remove Volume' }}
      </Button>
    </template>
  </Dialog>
</template>
