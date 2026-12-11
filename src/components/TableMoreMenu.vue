<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref } from 'vue';
import AppIcon from './AppIcon.vue';

/**
 * The table header's overflow menu. Its panel stays mounted (v-show) so tools inside it
 * that open their own dialogs keep them alive after the panel closes.
 */
const open = ref(false);
const root = ref<HTMLElement | null>(null);

function onOutside(event: PointerEvent): void {
  if (!open.value) return;
  const target = event.target;
  if (target instanceof Node && root.value?.contains(target)) return;
  // A dialog opened from the panel is teleported to <body>: closing the panel is enough.
  open.value = false;
}

function onKey(event: KeyboardEvent): void {
  if (event.key === 'Escape') open.value = false;
}

onMounted(() => {
  window.addEventListener('pointerdown', onOutside);
  window.addEventListener('keydown', onKey);
});
onBeforeUnmount(() => {
  window.removeEventListener('pointerdown', onOutside);
  window.removeEventListener('keydown', onKey);
});
</script>

<template>
  <div ref="root" class="table-more">
    <button
      class="table-icon-button table-more-trigger"
      type="button"
      aria-label="更多"
      title="更多"
      aria-haspopup="true"
      :aria-expanded="open"
      @click="open = !open"
    >
      <AppIcon name="more" />
    </button>
    <div
      v-show="open"
      class="table-more-panel"
      role="group"
      aria-label="更多工具"
      @click="
        (event) => {
          if ((event.target as HTMLElement).closest('[data-closes-menu]')) open = false;
        }
      "
    >
      <slot />
    </div>
  </div>
</template>
