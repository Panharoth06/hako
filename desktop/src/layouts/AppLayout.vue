<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref } from 'vue';
import { useRoute } from 'vue-router';
import AppHeader from '@/components/layout/AppHeader.vue';
import AppSidebar from '@/components/layout/AppSidebar.vue';
import CommandPaletteDialog from '@/components/layout/CommandPaletteDialog.vue';
import UpdateBanner from '@/components/layout/UpdateBanner.vue';
import { useAppUpdater } from '@/composables/useAppUpdater';
import { usePlatformShortcuts } from '@/composables/usePlatformShortcuts';

const route = useRoute();
const fullHeightMode = computed(() => route?.meta?.fullHeight);
const isFullHeightAlways = computed(() => fullHeightMode.value === true);
const isFullHeightLg = computed(() => fullHeightMode.value === 'lg');
const commandPaletteOpen = ref(false);
const { isCommandShortcut } = usePlatformShortcuts();
const { maybeCheckOnStartup } = useAppUpdater();

let startupTimer: ReturnType<typeof setTimeout> | null = null;

function handleGlobalKeydown(event: KeyboardEvent) {
  if (isCommandShortcut(event, 'k')) {
    event.preventDefault();
    commandPaletteOpen.value = !commandPaletteOpen.value;
  }
}

onMounted(() => {
  window.addEventListener('keydown', handleGlobalKeydown);
  startupTimer = setTimeout(() => {
    maybeCheckOnStartup();
  }, 2500);
});

onUnmounted(() => {
  window.removeEventListener('keydown', handleGlobalKeydown);
  if (startupTimer !== null) {
    clearTimeout(startupTimer);
    startupTimer = null;
  }
});
</script>

<template>
  <div class="flex h-screen w-full overflow-hidden bg-canvas text-fg">
    <a
      href="#main-content"
      class="visually-hidden fixed left-3 top-3 z-50 rounded-control bg-accent px-3 py-1.5 text-meta font-medium text-accent-fg"
    >
      Skip to main content
    </a>

    <AppSidebar />

    <div class="flex min-w-0 flex-1 flex-col overflow-hidden">
      <AppHeader @open-command-palette="commandPaletteOpen = true" />
      <UpdateBanner />

      <main
        id="main-content"
        tabindex="-1"
        :class="[
          'flex-1 dv-scroll px-4 py-5 focus:outline-none sm:px-6 sm:py-6',
          isFullHeightAlways
            ? 'flex min-h-0 flex-col overflow-hidden'
            : isFullHeightLg
              ? 'overflow-y-auto lg:flex lg:min-h-0 lg:flex-col lg:overflow-hidden'
              : 'overflow-y-auto',
        ]"
      >
        <div
          :class="[
            'w-full',
            isFullHeightAlways && 'flex min-h-0 flex-1 flex-col',
            isFullHeightLg && 'lg:flex lg:min-h-0 lg:flex-1 lg:flex-col',
          ]"
        >
          <slot />
        </div>
      </main>
    </div>

    <CommandPaletteDialog v-model:open="commandPaletteOpen" />
  </div>
</template>
