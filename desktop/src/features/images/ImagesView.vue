<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue';
import {
  Download,
  Eye,
  Layers,
  RefreshCw,
  Server as ServerIcon,
  Tag,
  Trash2,
} from 'lucide-vue-next';
import MetricSummaryCard from '@/components/dashboard/MetricSummaryCard.vue';
import ImageInspectDialog from '@/components/images/ImageInspectDialog.vue';
import PruneImagesDialog from '@/components/images/PruneImagesDialog.vue';
import PullImageDialog from '@/components/images/PullImageDialog.vue';
import RemoveImageDialog from '@/components/images/RemoveImageDialog.vue';
import TagImageDialog from '@/components/images/TagImageDialog.vue';
import ServerDisconnectedState from '@/components/servers/ServerDisconnectedState.vue';
import Badge from '@/components/ui/Badge.vue';
import Button from '@/components/ui/Button.vue';
import EmptyState from '@/components/ui/EmptyState.vue';
import ErrorBanner from '@/components/ui/ErrorBanner.vue';
import PageHeader from '@/components/ui/PageHeader.vue';
import SearchInput from '@/components/ui/SearchInput.vue';
import Skeleton from '@/components/ui/Skeleton.vue';
import Tabs from '@/components/ui/Tabs.vue';
import TabsList from '@/components/ui/TabsList.vue';
import TabsTrigger from '@/components/ui/TabsTrigger.vue';
import { useImages } from '@/composables/useImages';
import { useServers } from '@/composables/useServers';
import { toAppError } from '@/services/tauri/client';
import { useConnectionStore } from '@/stores/connection';
import { useServerStore } from '@/stores/server';
import type { AppError, DockerImage } from '@/types/ipc';
import { formatBytes, formatDateTime, formatShortId } from '@/utils/formatters';

const serverStore = useServerStore();
const connectionStore = useConnectionStore();
const { loadServers, connectServer } = useServers();

const {
  images,
  filteredImages,
  loading,
  refreshing,
  error,
  announcement,
  searchQuery,
  usageFilter,
  inUseCount,
  unusedCount,
  totalSizeBytes,
  unusedBytes,
  danglingBytes,
  pullState,
  refreshImages,
  startPull,
  cancelPull,
  resetPullState,
  tagImage,
  removeImage,
  pruneImages,
} = useImages(() => serverStore.selectedServer?.id);

const pullDialogOpen = ref(false);
const pruneDialogOpen = ref(false);
const pruning = ref(false);
const pruneError = ref<AppError | null>(null);

const tagTarget = ref<DockerImage | null>(null);
const tagging = ref(false);
const tagError = ref<AppError | null>(null);

const inspectTarget = ref<DockerImage | null>(null);

const removeTarget = ref<DockerImage | null>(null);
const removing = ref(false);
const removeError = ref<AppError | null>(null);

const explicitConnectionState = computed(() => {
  const srv = serverStore.selectedServer;
  return srv ? connectionStore.statusByServer[srv.id] : undefined;
});

const isDisconnected = computed(
  () =>
    explicitConnectionState.value === 'DISCONNECTED' ||
    explicitConnectionState.value === 'CONNECTING' ||
    explicitConnectionState.value === 'AUTHENTICATING' ||
    explicitConnectionState.value === 'RECONNECTING',
);

const reclaimableBarPercent = computed(() =>
  totalSizeBytes.value > 0 ? (unusedBytes.value / totalSizeBytes.value) * 100 : 0,
);

async function syncImages() {
  if (serverStore.loading) return;
  if (isDisconnected.value) {
    images.value = [];
    error.value = null;
    loading.value = false;
    return;
  }
  await refreshImages();
}

async function handleRetry() {
  const srv = serverStore.selectedServer;
  if (srv && error.value?.code === 'AGENT_UNAVAILABLE' && !connectionStore.isConnected(srv.id)) {
    await connectServer(srv.id);
  }
  await syncImages();
}

onMounted(async () => {
  if (serverStore.servers.length === 0) {
    await loadServers();
  }
  await syncImages();
});

watch([() => serverStore.selectedServer?.id, isDisconnected], () => {
  resetPullState();
  pullDialogOpen.value = false;
  pruneDialogOpen.value = false;
  tagTarget.value = null;
  inspectTarget.value = null;
  removeTarget.value = null;
  void syncImages();
});

function openPullDialog() {
  resetPullState();
  pullDialogOpen.value = true;
}

async function handlePull(reference: string) {
  const ok = await startPull(reference);
  if (ok) {
    pullDialogOpen.value = false;
  }
}

function openPruneDialog() {
  pruneError.value = null;
  pruneDialogOpen.value = true;
}

async function handlePruneConfirm(allUnused: boolean) {
  pruning.value = true;
  pruneError.value = null;
  try {
    await pruneImages(allUnused);
    pruneDialogOpen.value = false;
  } catch (err) {
    pruneError.value = toAppError(err, serverStore.selectedServer?.id);
  } finally {
    pruning.value = false;
  }
}

function openTagDialog(img: DockerImage) {
  tagError.value = null;
  tagTarget.value = img;
}

async function handleTagConfirm(payload: { imageId: string; repository: string; tag: string }) {
  tagging.value = true;
  tagError.value = null;
  try {
    await tagImage(payload.imageId, payload.repository, payload.tag);
    tagTarget.value = null;
  } catch (err) {
    tagError.value = toAppError(err, serverStore.selectedServer?.id);
  } finally {
    tagging.value = false;
  }
}

function openRemoveDialog(img: DockerImage) {
  removeError.value = null;
  removeTarget.value = img;
}

async function handleRemoveConfirm(force: boolean) {
  if (!removeTarget.value) return;
  removing.value = true;
  removeError.value = null;
  try {
    await removeImage(removeTarget.value.id, force);
    removeTarget.value = null;
  } catch (err) {
    removeError.value = toAppError(err, serverStore.selectedServer?.id);
  } finally {
    removing.value = false;
  }
}

function shortImageId(id: string): string {
  return formatShortId(id.replace(/^sha256:/, ''), 12);
}

function resetFilters() {
  searchQuery.value = '';
  usageFilter.value = 'all';
}

const headerLabelClass = 'text-3xs font-semibold uppercase tracking-widest text-fg-subtle';
</script>

<template>
  <div class="space-y-5">
    <div class="sr-only" aria-live="polite" aria-atomic="true">
      {{ announcement }}
    </div>

    <PageHeader
      title="Images"
      :description="
        serverStore.selectedServer
          ? `Host: ${serverStore.selectedServer.name} · ${serverStore.selectedServer.host}`
          : 'Select a server to manage Docker images.'
      "
    >
      <template #actions>
        <template v-if="serverStore.selectedServer && !isDisconnected">
          <Button size="sm" @click="openPullDialog">
            <Download class="h-3.5 w-3.5" aria-hidden="true" />
            Pull Image
          </Button>
          <Button
            variant="outline"
            size="sm"
            :disabled="unusedCount === 0 || loading"
            @click="openPruneDialog"
          >
            <Trash2 class="h-3.5 w-3.5" aria-hidden="true" />
            Prune
          </Button>
          <Button variant="outline" size="sm" :disabled="refreshing" @click="syncImages">
            <RefreshCw
              class="h-3.5 w-3.5"
              :class="{ 'animate-spin': refreshing }"
              aria-hidden="true"
            />
            Refresh
          </Button>
        </template>
      </template>
    </PageHeader>

    <ServerDisconnectedState
      v-if="serverStore.selectedServer && isDisconnected"
      :server="serverStore.selectedServer"
      @connected="syncImages"
    />

    <template v-else>
      <section
        aria-label="Image storage summary"
        class="grid grid-cols-1 gap-px overflow-hidden rounded-card border border-border bg-border sm:grid-cols-3"
      >
        <MetricSummaryCard
          class="bg-surface"
          title="Total Images"
          :value="String(images.length)"
          :subtitle="`${inUseCount} in use · ${unusedCount} unused`"
          :loading="loading"
        />
        <MetricSummaryCard
          class="bg-surface"
          title="Total Size"
          :value="formatBytes(totalSizeBytes)"
          subtitle="Combined image layers"
          :loading="loading"
        />
        <MetricSummaryCard
          class="bg-surface"
          title="Reclaimable"
          :value="formatBytes(unusedBytes)"
          :subtitle="`${formatBytes(danglingBytes)} dangling · ${unusedCount} unused`"
          info-text="Dangling layers are untagged build/pull leftovers. Unused images include tagged images not referenced by any container."
          :bar-percent="reclaimableBarPercent"
          bar-tone="warning"
          :loading="loading"
        />
      </section>

      <div class="flex flex-wrap items-center justify-between gap-3">
        <Tabs v-model="usageFilter">
          <TabsList aria-label="Filter images by usage">
            <TabsTrigger value="all">All ({{ images.length }})</TabsTrigger>
            <TabsTrigger value="in-use">In Use ({{ inUseCount }})</TabsTrigger>
            <TabsTrigger value="unused">Unused ({{ unusedCount }})</TabsTrigger>
          </TabsList>
        </Tabs>

        <SearchInput
          v-model="searchQuery"
          placeholder="Filter by repository, tag, ID..."
          aria-label="Search images"
          :match-count="filteredImages.length"
          :total-count="images.length"
          slash-focus
          class="w-full sm:w-80"
        />
      </div>

      <ErrorBanner v-if="error" :error="error" @retry="handleRetry" />

      <div
        v-if="!error || loading || images.length > 0"
        class="overflow-hidden rounded-card border border-border bg-surface"
      >
        <div v-if="loading" class="space-y-0 p-3">
          <div v-for="n in 5" :key="n" class="flex h-12 items-center">
            <Skeleton class="h-8 w-full" />
          </div>
        </div>

        <EmptyState
          v-else-if="!serverStore.selectedServer"
          title="No server selected"
          description="Choose a server in the top bar to list its images."
          :icon="ServerIcon"
        />

        <EmptyState
          v-else-if="!error && filteredImages.length === 0"
          :title="images.length === 0 ? 'No images' : 'No images match'"
          :description="
            images.length === 0
              ? 'Pull an image from a registry to get started.'
              : 'Try a different usage filter or search term.'
          "
          :icon="Layers"
        >
          <Button v-if="images.length === 0" size="sm" @click="openPullDialog">
            <Download class="h-3.5 w-3.5" aria-hidden="true" />
            Pull Image
          </Button>
          <Button v-else variant="outline" size="sm" @click="resetFilters">Clear filters</Button>
        </EmptyState>

        <div
          v-else
          tabindex="0"
          role="region"
          aria-label="Docker images"
          class="overflow-x-auto dv-scroll"
        >
          <table class="w-full min-w-180 table-fixed border-collapse text-left">
            <colgroup>
              <col class="w-4/12" />
              <col class="w-2/12" />
              <col class="w-1/12" />
              <col class="w-2/12" />
              <col class="w-2/12" />
              <col class="w-28" />
            </colgroup>
            <thead>
              <tr class="border-b border-border bg-surface-muted/60">
                <th scope="col" :class="['px-4 py-2.5 font-semibold', headerLabelClass]">
                  Repository &amp; Tag
                </th>
                <th scope="col" :class="['px-3 py-2.5 font-semibold', headerLabelClass]">
                  Image ID
                </th>
                <th scope="col" :class="['px-3 py-2.5 font-semibold', headerLabelClass]">Size</th>
                <th scope="col" :class="['px-3 py-2.5 font-semibold', headerLabelClass]">Usage</th>
                <th scope="col" :class="['px-3 py-2.5 font-semibold', headerLabelClass]">
                  Created
                </th>
                <th scope="col" :class="['px-4 py-2.5 text-right font-semibold', headerLabelClass]">
                  Actions
                </th>
              </tr>
            </thead>
            <tbody class="divide-y divide-border/70">
              <tr
                v-for="img in filteredImages"
                :key="img.id"
                class="transition-colors hover:bg-surface-muted/50"
              >
                <td class="px-4 py-2.5 align-middle">
                  <div v-if="img.repoTags.length > 0" class="flex flex-wrap items-center gap-1.5">
                    <span
                      v-for="tag in img.repoTags"
                      :key="tag"
                      class="truncate font-mono text-meta font-medium text-fg"
                    >
                      {{ tag }}
                    </span>
                  </div>
                  <div v-else class="flex items-center gap-2">
                    <span class="font-mono text-meta text-fg-subtle"
                      >&lt;none&gt;:&lt;none&gt;</span
                    >
                    <Badge variant="warning">dangling</Badge>
                  </div>
                </td>

                <td class="px-3 py-2.5 align-middle font-mono text-2xs text-fg-muted">
                  {{ shortImageId(img.id) }}
                </td>

                <td class="px-3 py-2.5 align-middle font-mono text-2xs text-fg tabular-nums">
                  {{ formatBytes(img.sizeBytes) }}
                </td>

                <td class="px-3 py-2.5 align-middle">
                  <div v-if="img.containersCount > 0" class="space-y-0.5">
                    <Badge variant="success" :title="img.containerNames.join(', ')">
                      In use by {{ img.containersCount }}
                    </Badge>
                    <p
                      v-if="img.containerNames.length > 0"
                      class="truncate text-3xs text-fg-subtle"
                      :title="img.containerNames.join(', ')"
                    >
                      {{ img.containerNames.join(', ') }}
                    </p>
                  </div>
                  <Badge v-else variant="warning">Unused</Badge>
                </td>

                <td class="px-3 py-2.5 align-middle font-mono text-2xs text-fg-subtle">
                  {{ formatDateTime(img.createdAt) }}
                </td>

                <td class="px-4 py-2.5 text-right align-middle">
                  <div class="inline-flex items-center justify-end gap-1">
                    <Button
                      variant="ghost"
                      size="icon-sm"
                      :aria-label="`Tag image ${img.repoTags[0] || shortImageId(img.id)}`"
                      @click="openTagDialog(img)"
                    >
                      <Tag class="h-3.5 w-3.5" aria-hidden="true" />
                    </Button>
                    <Button
                      variant="ghost"
                      size="icon-sm"
                      :aria-label="`Inspect image ${img.repoTags[0] || shortImageId(img.id)}`"
                      @click="inspectTarget = img"
                    >
                      <Eye class="h-3.5 w-3.5" aria-hidden="true" />
                    </Button>
                    <Button
                      variant="ghost"
                      size="icon-sm"
                      class="text-danger hover:bg-danger-soft"
                      :aria-label="`Remove image ${img.repoTags[0] || shortImageId(img.id)}`"
                      @click="openRemoveDialog(img)"
                    >
                      <Trash2 class="h-3.5 w-3.5" aria-hidden="true" />
                    </Button>
                  </div>
                </td>
              </tr>
            </tbody>
          </table>
        </div>
      </div>
    </template>

    <PullImageDialog
      :open="pullDialogOpen"
      :pull-state="pullState"
      @update:open="pullDialogOpen = $event"
      @pull="handlePull"
      @cancel="cancelPull"
    />

    <PruneImagesDialog
      :open="pruneDialogOpen"
      :images="images"
      :submitting="pruning"
      :error="pruneError"
      @update:open="pruneDialogOpen = $event"
      @confirm="handlePruneConfirm"
    />

    <TagImageDialog
      :open="tagTarget !== null"
      :image="tagTarget"
      :submitting="tagging"
      :error="tagError"
      @update:open="
        (open) => {
          if (!open) tagTarget = null;
        }
      "
      @confirm="handleTagConfirm"
    />

    <ImageInspectDialog
      :open="inspectTarget !== null"
      :image="inspectTarget"
      @update:open="
        (open) => {
          if (!open) inspectTarget = null;
        }
      "
    />

    <RemoveImageDialog
      :open="removeTarget !== null"
      :image="removeTarget"
      :submitting="removing"
      :error="removeError"
      @update:open="
        (open) => {
          if (!open) removeTarget = null;
        }
      "
      @confirm="handleRemoveConfirm"
    />
  </div>
</template>
