<script setup lang="ts">
import { computed, inject, onUnmounted, ref, watch } from 'vue';
import { routerKey } from 'vue-router';
import { ArrowUpRight, Eye, EyeOff } from 'lucide-vue-next';
import Badge from '@/components/ui/Badge.vue';
import Button from '@/components/ui/Button.vue';
import type { ContainerDetails, ContainerEnvVar } from '@/types/ipc';
import { isSensitiveEnvKey } from '@/utils/formatters';

const props = defineProps<{
  details: ContainerDetails;
}>();

const router = inject(routerKey, null);
const revealedKeys = ref<Set<string>>(new Set());

function openVolumeResource(volumeName: string) {
  void router?.push({ path: '/volumes', query: { q: volumeName } });
}

function openNetworkResource(networkName: string) {
  void router?.push({ path: '/networks', query: { q: networkName } });
}

watch(
  () => props.details.id,
  () => {
    revealedKeys.value = new Set();
  },
);

onUnmounted(() => {
  revealedKeys.value = new Set();
});

function isVarSensitive(item: ContainerEnvVar): boolean {
  return item.sensitive || isSensitiveEnvKey(item.key);
}

function isRevealed(key: string): boolean {
  return revealedKeys.value.has(key);
}

function toggleReveal(key: string) {
  const next = new Set(revealedKeys.value);
  if (next.has(key)) {
    next.delete(key);
  } else {
    next.add(key);
  }
  revealedKeys.value = next;
}

const sensitiveKeys = computed(() =>
  props.details.env.filter((item) => isVarSensitive(item)).map((item) => item.key),
);

const allSensitiveRevealed = computed(
  () =>
    sensitiveKeys.value.length > 0 &&
    sensitiveKeys.value.every((key) => revealedKeys.value.has(key)),
);

function toggleRevealAll() {
  if (allSensitiveRevealed.value) {
    revealedKeys.value = new Set();
  } else {
    revealedKeys.value = new Set(sensitiveKeys.value);
  }
}

const labelClass = 'text-3xs font-semibold uppercase tracking-widest text-fg-subtle';
</script>

<template>
  <div class="space-y-4">
    <section class="overflow-hidden rounded-card border border-border bg-surface">
      <div
        class="flex flex-wrap items-center justify-between gap-2 border-b border-border px-4 py-3"
      >
        <div>
          <h2 class="text-section font-semibold text-fg">Environment Variables</h2>
          <p class="mt-0.5 text-2xs text-fg-muted">
            Sensitive values are masked by default and reset when leaving this container.
          </p>
        </div>

        <Button
          v-if="sensitiveKeys.length > 0"
          variant="outline"
          size="xs"
          class="min-w-40 justify-center"
          :aria-pressed="allSensitiveRevealed"
          @click="toggleRevealAll"
        >
          <EyeOff v-if="allSensitiveRevealed" class="h-3.5 w-3.5" aria-hidden="true" />
          <Eye v-else class="h-3.5 w-3.5" aria-hidden="true" />
          {{ allSensitiveRevealed ? 'Hide Sensitive' : 'Reveal All Sensitive' }}
        </Button>
      </div>

      <p v-if="props.details.env.length === 0" class="py-8 text-center text-2xs text-fg-muted">
        No environment variables configured.
      </p>

      <div
        v-else
        tabindex="0"
        role="region"
        aria-label="Environment Variables"
        class="overflow-x-auto dv-scroll"
      >
        <table class="w-full min-w-120 table-fixed border-collapse text-left">
          <colgroup>
            <col class="w-5/12" />
            <col />
            <col class="w-28" />
          </colgroup>
          <thead>
            <tr class="border-b border-border text-fg-subtle">
              <th scope="col" :class="['px-4 py-2 font-semibold', labelClass]">Key</th>
              <th scope="col" :class="['px-4 py-2 font-semibold', labelClass]">Value</th>
              <th scope="col" :class="['px-4 py-2 text-right font-semibold', labelClass]">
                Visibility
              </th>
            </tr>
          </thead>
          <tbody>
            <tr
              v-for="item in props.details.env"
              :key="item.key"
              class="border-b border-border/70 transition-colors last:border-b-0 hover:bg-surface-muted/50"
            >
              <td class="px-4 py-2 align-top font-mono text-2xs font-medium text-fg">
                <div class="flex flex-wrap items-center gap-2">
                  <span class="break-all">{{ item.key }}</span>
                  <Badge v-if="isVarSensitive(item)" variant="warning">Sensitive</Badge>
                </div>
              </td>
              <td class="px-4 py-2 align-top font-mono text-2xs text-fg-muted break-all">
                <span v-if="isVarSensitive(item) && !isRevealed(item.key)">••••••••</span>
                <span v-else>{{ item.value }}</span>
              </td>
              <td class="px-4 py-2 text-right align-top">
                <Button
                  v-if="isVarSensitive(item)"
                  variant="ghost"
                  size="xs"
                  class="min-w-20 justify-center"
                  :aria-pressed="isRevealed(item.key)"
                  :aria-label="isRevealed(item.key) ? `Hide ${item.key}` : `Reveal ${item.key}`"
                  @click="toggleReveal(item.key)"
                >
                  <EyeOff v-if="isRevealed(item.key)" class="h-3.5 w-3.5" aria-hidden="true" />
                  <Eye v-else class="h-3.5 w-3.5" aria-hidden="true" />
                  {{ isRevealed(item.key) ? 'Hide' : 'Reveal' }}
                </Button>
                <span v-else class="inline-block min-w-20 text-center text-2xs text-fg-subtle">
                  Plain
                </span>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
    </section>

    <div class="grid grid-cols-1 items-start gap-4 lg:grid-cols-2">
      <section class="rounded-card border border-border bg-surface p-4">
        <h2 class="border-b border-border pb-3 text-section font-semibold text-fg">Mounts</h2>
        <p v-if="props.details.mounts.length === 0" class="py-8 text-center text-2xs text-fg-muted">
          No mounts attached.
        </p>
        <ul v-else class="mt-3 space-y-2" role="list">
          <li
            v-for="(mount, idx) in props.details.mounts"
            :key="idx"
            class="rounded-control border border-border bg-surface-muted/50 p-2.5 font-mono text-2xs"
          >
            <div class="flex items-center justify-between gap-2">
              <Badge variant="outline">{{ mount.type }}</Badge>
              <Badge :variant="mount.rw ? 'info' : 'secondary'">
                {{ mount.rw ? 'rw' : 'ro' }}
              </Badge>
            </div>
            <p v-if="mount.type === 'volume'" class="mt-1.5">
              <button
                type="button"
                class="inline-flex items-center gap-1 break-all text-left font-medium text-fg underline decoration-border-strong underline-offset-2 transition-colors hover:text-accent cursor-pointer"
                :aria-label="`Open volume ${mount.source}`"
                @click="openVolumeResource(mount.source)"
              >
                <span>{{ mount.source }}</span>
                <ArrowUpRight class="h-3 w-3 shrink-0 text-fg-subtle" aria-hidden="true" />
              </button>
            </p>
            <p v-else class="mt-1.5 break-all text-fg">{{ mount.source }}</p>
            <p class="mt-0.5 break-all text-fg-muted">-&gt; {{ mount.destination }}</p>
          </li>
        </ul>
      </section>

      <section class="rounded-card border border-border bg-surface p-4">
        <h2 class="border-b border-border pb-3 text-section font-semibold text-fg">Networks</h2>
        <p
          v-if="props.details.networks.length === 0"
          class="py-8 text-center text-2xs text-fg-muted"
        >
          No network attachments.
        </p>
        <ul v-else class="mt-3 space-y-2" role="list">
          <li
            v-for="net in props.details.networks"
            :key="net.networkName"
            class="rounded-control border border-border bg-surface-muted/50 p-2.5 text-2xs"
          >
            <button
              type="button"
              class="inline-flex items-center gap-1 font-semibold text-fg underline decoration-border-strong underline-offset-2 transition-colors hover:text-accent cursor-pointer"
              :aria-label="`Open network ${net.networkName}`"
              @click="openNetworkResource(net.networkName)"
            >
              <span>{{ net.networkName }}</span>
              <ArrowUpRight class="h-3 w-3 shrink-0 text-fg-subtle" aria-hidden="true" />
            </button>
            <p class="mt-1 font-mono text-fg-muted">
              IP: {{ net.ipAddress || '—' }} · Gateway: {{ net.gateway || '—' }}
            </p>
            <p class="mt-0.5 font-mono text-fg-subtle">MAC: {{ net.macAddress || '—' }}</p>
          </li>
        </ul>
      </section>
    </div>
  </div>
</template>
