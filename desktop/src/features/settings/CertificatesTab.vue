<script setup lang="ts">
import { onMounted, ref } from 'vue';
import { ShieldAlert } from 'lucide-vue-next';
import Badge from '@/components/ui/Badge.vue';
import EmptyState from '@/components/ui/EmptyState.vue';
import ErrorBanner from '@/components/ui/ErrorBanner.vue';
import Skeleton from '@/components/ui/Skeleton.vue';
import { getIpcClient, toAppError } from '@/services/tauri/client';
import type { AppError, PinnedCertificate } from '@/types/ipc';
import { formatDateTime } from '@/utils/formatters';

const certificates = ref<PinnedCertificate[]>([]);
const loading = ref(true);
const error = ref<AppError | null>(null);

async function loadCertificates() {
  loading.value = true;
  error.value = null;
  try {
    certificates.value = await getIpcClient().certificatesList();
  } catch (err) {
    error.value = toAppError(err);
  } finally {
    loading.value = false;
  }
}

onMounted(() => {
  void loadCertificates();
});

const labelClass = 'text-3xs font-semibold uppercase tracking-widest text-fg-subtle';
</script>

<template>
  <div class="space-y-4">
    <div
      role="note"
      class="flex items-start gap-2.5 rounded-control border border-warning-border bg-warning-soft px-3.5 py-2.5 text-meta"
    >
      <ShieldAlert class="mt-0.5 h-4 w-4 shrink-0 text-warning" aria-hidden="true" />
      <p class="text-fg">
        Client ECDSA P-256 private keys and pinned server SHA-256 fingerprints are stored in your OS
        Keychain. Revoke a compromised client identity on the server with
        <span class="font-mono">dockview-agent revoke &lt;fingerprint&gt;</span>.
      </p>
    </div>

    <ErrorBanner v-if="error" :error="error" @retry="loadCertificates" />

    <div v-if="loading" class="space-y-2.5">
      <Skeleton v-for="n in 2" :key="n" class="h-28 w-full" />
    </div>

    <div v-else-if="certificates.length === 0" class="rounded-card border border-border bg-surface">
      <EmptyState
        title="No pinned certificates"
        description="Direct mTLS servers appear here after enrollment."
        :icon="ShieldAlert"
      />
    </div>

    <ul v-else class="space-y-3" role="list">
      <li
        v-for="cert in certificates"
        :key="cert.id"
        class="space-y-3 rounded-card border border-border bg-surface p-4"
      >
        <div class="flex flex-wrap items-center justify-between gap-2">
          <div class="flex min-w-0 items-center gap-2">
            <span class="truncate text-body font-semibold text-fg">{{ cert.serverName }}</span>
            <span class="truncate font-mono text-2xs text-fg-muted">{{ cert.host }}</span>
          </div>
          <Badge variant="info">{{ cert.role }}</Badge>
        </div>

        <dl class="grid grid-cols-1 gap-3 border-t border-border pt-3">
          <div>
            <dt :class="labelClass">Pinned Server SHA-256</dt>
            <dd
              class="mt-1 break-all rounded-control bg-surface-muted px-2.5 py-1.5 font-mono text-2xs text-fg"
            >
              {{ cert.serverFingerprintSha256 }}
            </dd>
          </div>
          <div>
            <dt :class="labelClass">Client Certificate SHA-256</dt>
            <dd class="mt-1 break-all font-mono text-2xs text-fg-muted">
              {{ cert.clientFingerprintSha256 }}
            </dd>
          </div>
          <div>
            <dt :class="labelClass">Enrolled</dt>
            <dd class="mt-1 font-mono text-2xs text-fg-muted">
              {{ formatDateTime(cert.enrolledAt) }}
            </dd>
          </div>
        </dl>
      </li>
    </ul>
  </div>
</template>
