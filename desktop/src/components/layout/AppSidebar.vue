<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { PanelLeftClose, PanelLeftOpen } from 'lucide-vue-next';
import BrandMark from '@/components/ui/BrandMark.vue';
import Tooltip from '@/components/ui/Tooltip.vue';
import { APP_NAV_ITEMS, type NavItem } from '@/lib/navigation';
import { cn } from '@/lib/utils';
import { useConnectionStore } from '@/stores/connection';
import { useServerStore } from '@/stores/server';

export type { NavItem };

const navItems = APP_NAV_ITEMS;

const route = useRoute();
const router = useRouter();
const serverStore = useServerStore();
const connectionStore = useConnectionStore();
const itemRefs = ref<HTMLButtonElement[]>([]);
const collapsed = ref(false);

const navSections = computed(() => [
  {
    id: 'core',
    title: null as string | null,
    items: navItems
      .map((item, index) => ({ item, index }))
      .filter((entry) => entry.item.section === 'core'),
  },
  {
    id: 'resources',
    title: 'Resources',
    items: navItems
      .map((item, index) => ({ item, index }))
      .filter((entry) => entry.item.section === 'resources'),
  },
  {
    id: 'telemetry',
    title: 'Telemetry',
    items: navItems
      .map((item, index) => ({ item, index }))
      .filter((entry) => entry.item.section === 'telemetry'),
  },
  {
    id: 'system',
    title: null as string | null,
    items: navItems
      .map((item, index) => ({ item, index }))
      .filter((entry) => entry.item.section === 'system'),
  },
]);

const activeIndex = computed(() => {
  const path = route.path;
  if (path === '/') return 0;
  const idx = navItems.findIndex((item) => item.to !== '/' && path.startsWith(item.to));
  return idx >= 0 ? idx : 0;
});

const focusedIndex = ref(activeIndex.value);

const onlineCount = computed(
  () => serverStore.servers.filter((srv) => connectionStore.isConnected(srv.id)).length,
);
const totalCount = computed(() => serverStore.servers.length);

watch(activeIndex, (next) => {
  focusedIndex.value = next;
});

function setItemRef(el: unknown, index: number) {
  if (el instanceof HTMLButtonElement) {
    itemRefs.value[index] = el;
  }
}

function focusItem(index: number) {
  const wrapped = (index + navItems.length) % navItems.length;
  focusedIndex.value = wrapped;
  itemRefs.value[wrapped]?.focus();
}

function handleKeydown(event: KeyboardEvent, index: number) {
  switch (event.key) {
    case 'ArrowDown':
      event.preventDefault();
      focusItem(index + 1);
      break;
    case 'ArrowUp':
      event.preventDefault();
      focusItem(index - 1);
      break;
    case 'Home':
      event.preventDefault();
      focusItem(0);
      break;
    case 'End':
      event.preventDefault();
      focusItem(navItems.length - 1);
      break;
  }
}

function navigate(item: NavItem, index: number) {
  focusedIndex.value = index;
  void router.push(item.to);
}

function navTooltipText(item: NavItem): string {
  if (item.id === 'servers' && totalCount.value > 0) {
    return `${item.label} (${onlineCount.value}/${totalCount.value} online)`;
  }
  return item.label;
}
</script>

<template>
  <aside
    :class="
      cn(
        'flex shrink-0 flex-col border-r border-border bg-sidebar select-none transition-[width]',
        collapsed ? 'w-15' : 'w-58',
      )
    "
    aria-label="Sidebar"
  >
    <div
      :class="
        cn(
          'flex h-13 items-center border-b border-border',
          collapsed ? 'justify-center px-2' : 'justify-between px-3.5',
        )
      "
    >
      <div v-if="!collapsed" class="flex items-center gap-2.5 min-w-0">
        <div class="flex h-7 w-7 shrink-0 items-center justify-center text-fg">
          <BrandMark :size="20" />
        </div>
        <div class="min-w-0">
          <span class="block truncate text-body font-semibold tracking-tight text-fg">
            dockview
          </span>
        </div>
      </div>

      <Tooltip :text="collapsed ? 'Expand sidebar' : 'Collapse sidebar'" side="right">
        <button
          type="button"
          :aria-label="collapsed ? 'Expand sidebar' : 'Collapse sidebar'"
          :aria-expanded="!collapsed"
          class="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-control text-fg-subtle hover:bg-surface-muted hover:text-fg transition-colors cursor-pointer"
          @click="collapsed = !collapsed"
        >
          <PanelLeftOpen v-if="collapsed" class="h-4 w-4" aria-hidden="true" />
          <PanelLeftClose v-else class="h-4 w-4" aria-hidden="true" />
        </button>
      </Tooltip>
    </div>

    <nav aria-label="Primary" class="flex min-h-0 flex-1 flex-col overflow-y-auto p-2.5 dv-scroll">
      <template v-for="(section, sIdx) in navSections" :key="section.id">
        <div
          v-if="sIdx > 0 && section.id !== 'system'"
          class="my-3 border-t border-border"
          role="separator"
        />

        <div
          :class="
            section.id === 'system'
              ? 'mt-auto border-t border-border pt-3'
              : section.title
                ? 'space-y-1'
                : undefined
          "
        >
          <p
            v-if="!collapsed && section.title"
            class="px-2.5 pb-1 text-3xs font-semibold uppercase tracking-widest text-fg-subtle"
          >
            {{ section.title }}
          </p>
          <ul class="flex flex-col gap-0.5" role="list">
            <li v-for="{ item, index } in section.items" :key="item.id">
              <Tooltip :text="navTooltipText(item)" side="right" :disabled="!collapsed">
                <button
                  :ref="(el) => setItemRef(el, index)"
                  type="button"
                  :tabindex="focusedIndex === index ? 0 : -1"
                  :aria-current="activeIndex === index ? 'page' : undefined"
                  :aria-label="collapsed ? item.label : undefined"
                  :class="
                    cn(
                      'relative flex h-8.5 w-full items-center rounded-control text-left text-body font-medium transition-colors cursor-pointer',
                      collapsed ? 'justify-center px-0' : 'justify-between gap-2.5 px-2.5',
                      activeIndex === index
                        ? 'bg-accent-soft text-fg'
                        : 'text-fg-muted hover:bg-surface-muted hover:text-fg',
                    )
                  "
                  @click="navigate(item, index)"
                  @keydown="handleKeydown($event, index)"
                >
                  <span class="flex min-w-0 items-center gap-2.5">
                    <component
                      :is="item.icon"
                      :class="
                        cn(
                          'h-4 w-4 shrink-0',
                          activeIndex === index ? 'text-accent' : 'text-fg-subtle',
                        )
                      "
                      aria-hidden="true"
                    />
                    <span v-if="!collapsed" class="truncate">{{ item.label }}</span>
                  </span>
                  <span
                    v-if="!collapsed && item.id === 'servers' && totalCount > 0"
                    class="rounded-badge bg-surface px-1.5 py-0.5 font-mono text-3xs text-fg-muted border border-border"
                  >
                    {{ onlineCount }}/{{ totalCount }}
                  </span>
                </button>
              </Tooltip>
            </li>
          </ul>
        </div>
      </template>
    </nav>
  </aside>
</template>
