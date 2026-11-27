<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import Button from '@/components/ui/Button.vue';
import Dialog from '@/components/ui/Dialog.vue';
import ErrorBanner from '@/components/ui/ErrorBanner.vue';
import Input from '@/components/ui/Input.vue';
import type { AppError, DockerImage } from '@/types/ipc';

const props = defineProps<{
  open: boolean;
  image: DockerImage | null;
  submitting?: boolean;
  error?: AppError | null;
}>();

const emit = defineEmits<{
  'update:open': [value: boolean];
  confirm: [payload: { imageId: string; repository: string; tag: string }];
}>();

const repository = ref('');
const tag = ref('latest');
const fieldLabelClass = 'text-3xs font-semibold uppercase tracking-widest text-fg-subtle';

watch(
  () => [props.open, props.image] as const,
  ([isOpen, img]) => {
    if (!isOpen || !img) return;
    const firstTag = img.repoTags[0] ?? '';
    const lastColon = firstTag.lastIndexOf(':');
    if (lastColon > 0 && !firstTag.slice(lastColon + 1).includes('/')) {
      repository.value = firstTag.slice(0, lastColon);
      tag.value = firstTag.slice(lastColon + 1);
    } else {
      repository.value = firstTag;
      tag.value = 'latest';
    }
  },
  { immediate: true },
);

const canSubmit = computed(() => repository.value.trim().length > 0 && !props.submitting);

function handleSubmit() {
  if (!props.image || !canSubmit.value) return;
  emit('confirm', {
    imageId: props.image.id,
    repository: repository.value.trim(),
    tag: tag.value.trim() || 'latest',
  });
}
</script>

<template>
  <Dialog
    :open="props.open"
    title="Tag Image"
    description="Create a repository and tag alias pointing to this image."
    @update:open="emit('update:open', $event)"
  >
    <form id="tag-image-form" novalidate class="space-y-3" @submit.prevent="handleSubmit">
      <div class="space-y-1.5">
        <label for="tag-image-repo" :class="fieldLabelClass">Repository</label>
        <Input
          id="tag-image-repo"
          v-model="repository"
          placeholder="ghcr.io/acme/api-gateway"
          class="font-mono text-meta"
          required
        />
      </div>

      <div class="space-y-1.5">
        <label for="tag-image-tag" :class="fieldLabelClass">Tag</label>
        <Input id="tag-image-tag" v-model="tag" placeholder="latest" class="font-mono text-meta" />
      </div>

      <ErrorBanner v-if="props.error" :error="props.error" />
    </form>

    <template #footer>
      <Button variant="outline" @click="emit('update:open', false)">Cancel</Button>
      <Button type="submit" form="tag-image-form" :disabled="!canSubmit">
        {{ props.submitting ? 'Tagging...' : 'Apply Tag' }}
      </Button>
    </template>
  </Dialog>
</template>
