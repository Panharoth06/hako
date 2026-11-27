<script setup lang="ts">
import { computed } from 'vue';
import { cn } from '@/lib/utils';

const props = withDefaults(
  defineProps<{
    size?: number | string;
    label?: string;
    variant?: 'default' | 'black' | 'white';
  }>(),
  {
    variant: 'default',
  },
);

const colorClass = computed(() => {
  if (props.variant === 'black') return 'text-black';
  if (props.variant === 'white') return 'text-white';
  return 'text-fg';
});
</script>

<template>
  <svg
    xmlns="http://www.w3.org/2000/svg"
    :width="props.size ?? 24"
    :height="props.size ?? 24"
    viewBox="0 0 914.286 1024"
    shape-rendering="geometricPrecision"
    :role="props.label ? 'img' : undefined"
    :aria-label="props.label || undefined"
    :aria-hidden="props.label ? undefined : 'true'"
    :class="cn('shrink-0', colorClass)"
  >
    <path
      d="M 143.644 647.437 C 136.776 622.321 140.237 595.502 153.256 572.952 L 395.578 714.74 C 436.613 738.751 487.864 736.714 526.864 709.523 L 843.838 488.522 C 889.02 457.02 915.447 405.004 914.247 349.938 C 913.046 294.871 884.378 244.056 837.866 214.553 L 535.5 22.756 C 491.209 -5.339 435.266 -7.571 388.877 16.905 L 103.62 167.417 C 28.125 207.251 -9.767 294.019 12.326 376.47 L 404.075 159.974 C 435.86 142.408 474.278 141.709 506.681 158.106 L 744.986 278.697 C 768.897 290.797 786.775 312.203 794.422 337.886 C 802.068 363.57 798.809 391.269 785.41 414.476 L 522.332 283.519 C 475.163 260.039 419.012 263.739 375.333 293.205 L 72.535 497.475 C 28.467 527.203 1.473 576.387 0.058 629.526 C -1.356 682.664 22.983 733.214 65.407 765.245 L 368.997 994.461 C 421.023 1033.742 492.763 1033.857 544.914 994.743 L 837.486 775.314 C 874.321 747.688 896 704.33 896 658.286 L 896 604.741 L 512 826.444 C 478.402 845.842 437.057 846.054 403.262 827.001 L 189.82 706.667 C 167.138 693.88 150.512 672.553 143.644 647.437 Z M 195.971 512 C 264.754 582.173 358.881 621.714 457.143 621.714 C 555.404 621.714 649.532 582.173 718.315 512 C 649.532 441.827 555.404 402.286 457.143 402.286 C 358.881 402.286 264.754 441.827 195.971 512 Z"
      fill="currentColor"
      fill-rule="evenodd"
    />
    <path
      d="M 457.143 585.143 C 497.539 585.143 530.286 552.396 530.286 512 C 530.286 471.604 497.539 438.857 457.143 438.857 C 416.747 438.857 384 471.604 384 512 C 384 552.396 416.747 585.143 457.143 585.143 Z"
      fill="currentColor"
      fill-rule="evenodd"
    />
  </svg>
</template>
