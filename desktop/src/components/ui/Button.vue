<script setup lang="ts">
import { cva, type VariantProps } from 'class-variance-authority';
import { computed } from 'vue';
import { cn } from '@/lib/utils';

const buttonVariants = cva(
  'inline-flex select-none items-center justify-center gap-1.5 whitespace-nowrap rounded-control text-meta font-medium transition-colors disabled:pointer-events-none disabled:opacity-50 cursor-pointer',
  {
    variants: {
      variant: {
        default: 'border border-transparent bg-accent text-accent-fg hover:bg-accent-hover',
        secondary: 'border border-transparent bg-surface-muted text-fg hover:bg-border/60',
        outline:
          'border border-border bg-surface text-fg hover:border-border-strong hover:bg-surface-muted',
        ghost:
          'border border-transparent bg-transparent text-fg-muted hover:bg-surface-muted hover:text-fg',
        destructive: 'border border-transparent bg-danger text-danger-fg hover:opacity-90',
      },
      size: {
        xs: 'min-h-7 px-2 py-1 text-2xs',
        sm: 'min-h-8 px-2.5 py-1 text-meta',
        md: 'min-h-9 px-3 py-1.5 text-body',
        lg: 'min-h-10 px-4 py-2 text-section',
        icon: 'h-8 w-8 p-0',
        'icon-sm': 'h-7 w-7 p-0',
        'icon-lg': 'h-9 w-9 p-0',
      },
    },
    defaultVariants: {
      variant: 'default',
      size: 'md',
    },
  },
);

type ButtonVariants = VariantProps<typeof buttonVariants>;

const props = withDefaults(
  defineProps<{
    variant?: ButtonVariants['variant'];
    size?: ButtonVariants['size'];
    type?: 'button' | 'submit' | 'reset';
    disabled?: boolean;
    class?: string;
  }>(),
  {
    variant: 'default',
    size: 'md',
    type: 'button',
    disabled: false,
  },
);

const classes = computed(() =>
  cn(buttonVariants({ variant: props.variant, size: props.size }), props.class),
);
</script>

<template>
  <button :type="props.type" :disabled="props.disabled" :class="classes">
    <slot />
  </button>
</template>
