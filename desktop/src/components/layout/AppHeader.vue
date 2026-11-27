<script setup lang="ts">
import { computed } from 'vue';
import { Moon, Search, Sun } from 'lucide-vue-next';
import ServerSwitcher from '@/components/layout/ServerSwitcher.vue';
import Button from '@/components/ui/Button.vue';
import Kbd from '@/components/ui/Kbd.vue';
import { usePlatformShortcuts } from '@/composables/usePlatformShortcuts';
import { usePreferencesStore } from '@/stores/preferences';

const emit = defineEmits<{
  openCommandPalette: [];
}>();

const preferencesStore = usePreferencesStore();
const { formatShortcut } = usePlatformShortcuts();
const shortcutLabel = computed(() => formatShortcut('K'));
const themeToggleLabel = computed(() =>
  preferencesStore.resolvedTheme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme',
);

function toggleTheme() {
  const next = preferencesStore.resolvedTheme === 'dark' ? 'light' : 'dark';
  void preferencesStore.setTheme(next);
}
</script>

<template>
  <header
    class="grid h-13 shrink-0 grid-cols-[minmax(0,1fr)_auto_auto] items-center gap-3 border-b border-border bg-surface px-4 sm:grid-cols-[minmax(0,1fr)_minmax(240px,28rem)_minmax(0,1fr)]"
  >
    <div class="min-w-0">
      <ServerSwitcher />
    </div>

    <div class="w-full sm:justify-self-center">
      <Button
        variant="outline"
        size="sm"
        aria-label="Open command palette"
        aria-keyshortcuts="Meta+K Control+K"
        class="w-full justify-between gap-2 bg-surface-muted/50 px-3 text-fg-muted hover:bg-surface-muted"
        @click="emit('openCommandPalette')"
      >
        <span class="flex min-w-0 items-center gap-2">
          <Search class="h-3.5 w-3.5 shrink-0 text-fg-subtle" aria-hidden="true" />
          <span class="hidden truncate text-meta sm:inline">
            Search containers, stacks, pages...
          </span>
          <span class="truncate text-meta sm:hidden">Search</span>
        </span>
        <Kbd class="shrink-0">{{ shortcutLabel }}</Kbd>
      </Button>
    </div>

    <div class="flex justify-end">
      <Button
        variant="outline"
        size="icon"
        :aria-label="themeToggleLabel"
        class="text-fg-muted hover:text-fg"
        @click="toggleTheme"
      >
        <Sun v-if="preferencesStore.resolvedTheme === 'dark'" class="h-4 w-4" aria-hidden="true" />
        <Moon v-else class="h-4 w-4" aria-hidden="true" />
      </Button>
    </div>
  </header>
</template>
