<script setup lang="ts">
import { Download, RotateCw, X } from 'lucide-vue-next';
import Badge from '@/components/ui/Badge.vue';
import Button from '@/components/ui/Button.vue';
import { useAppUpdater } from '@/composables/useAppUpdater';

const {
  status,
  availableVersion,
  progressPercent,
  bannerVisible,
  installUpdateAndRelaunch,
  dismissUpdateBanner,
} = useAppUpdater();
</script>

<template>
  <div
    v-if="bannerVisible"
    role="status"
    aria-live="polite"
    class="flex flex-wrap items-center justify-between gap-3 border-b border-border bg-surface px-4 py-2 text-meta sm:px-6"
  >
    <div class="flex min-w-0 items-center gap-2.5">
      <Badge variant="info">Update</Badge>
      <p class="truncate text-fg">
        <template v-if="status === 'downloading'">
          Downloading Hako
          <span class="font-mono">v{{ availableVersion }}</span>
          <span v-if="progressPercent !== null" class="font-mono text-fg-muted">
            ({{ progressPercent }}%)
          </span>
        </template>
        <template v-else-if="status === 'ready'">
          Hako <span class="font-mono">v{{ availableVersion }}</span> is ready to apply.
        </template>
        <template v-else>
          Hako <span class="font-mono">v{{ availableVersion }}</span> is available.
        </template>
      </p>
    </div>

    <div class="flex items-center gap-1.5">
      <Button
        variant="default"
        size="xs"
        :disabled="status === 'downloading'"
        @click="installUpdateAndRelaunch"
      >
        <RotateCw v-if="status === 'ready'" class="h-3 w-3" aria-hidden="true" />
        <Download v-else class="h-3 w-3" aria-hidden="true" />
        {{
          status === 'downloading'
            ? 'Installing...'
            : status === 'ready'
              ? 'Restart to Apply'
              : 'Install & Restart'
        }}
      </Button>
      <Button
        v-if="status === 'available'"
        variant="ghost"
        size="icon-sm"
        aria-label="Dismiss update notification"
        @click="dismissUpdateBanner"
      >
        <X class="h-3.5 w-3.5" aria-hidden="true" />
      </Button>
    </div>
  </div>
</template>
