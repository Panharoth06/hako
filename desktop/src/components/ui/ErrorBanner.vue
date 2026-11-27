<script setup lang="ts">
import { AlertTriangle, RotateCw, ShieldAlert } from 'lucide-vue-next';
import Button from '@/components/ui/Button.vue';
import type { AppError } from '@/types/ipc';
import { cn } from '@/lib/utils';

const props = defineProps<{
  error: AppError;
  retrying?: boolean;
  class?: string;
}>();

const emit = defineEmits<{
  retry: [];
}>();

const isSecurityError = () =>
  props.error.code === 'CERTIFICATE_INVALID' || props.error.code === 'AUTHENTICATION_FAILED';
</script>

<template>
  <div
    role="alert"
    :class="
      cn(
        'flex items-start justify-between gap-3 rounded-control border px-3 py-2.5 text-meta',
        isSecurityError()
          ? 'border-danger-border bg-danger-soft text-danger'
          : 'border-warning-border bg-warning-soft text-warning',
        props.class,
      )
    "
  >
    <div class="flex min-w-0 items-start gap-2.5">
      <ShieldAlert v-if="isSecurityError()" class="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
      <AlertTriangle v-else class="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
      <div class="min-w-0">
        <span class="font-mono text-2xs font-semibold uppercase tracking-wide">{{
          props.error.code
        }}</span>
        <p class="mt-0.5 text-fg">{{ props.error.message }}</p>
      </div>
    </div>

    <Button
      v-if="props.error.retryable"
      variant="outline"
      size="xs"
      :disabled="props.retrying"
      class="shrink-0"
      @click="emit('retry')"
    >
      <RotateCw class="h-3 w-3" :class="{ 'animate-spin': props.retrying }" aria-hidden="true" />
      Retry
    </Button>
  </div>
</template>
