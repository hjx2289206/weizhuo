<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref, useId } from 'vue'
import AppIcon from './AppIcon.vue'

defineProps<{ title: string; subtitle?: string }>()
const emit = defineEmits<{ close: [] }>()
const root = ref<HTMLDialogElement | null>(null)
const titleId = useId()

onMounted(() => root.value?.showModal())
onBeforeUnmount(() => root.value?.close())
</script>

<template>
  <Teleport to="body">
    <dialog ref="root" class="replay-stage" :aria-labelledby="titleId" @cancel.prevent="emit('close')">
      <header class="replay-stage-header">
        <button class="replay-stage-button" type="button" aria-label="退出回放" autofocus @click="emit('close')">
          <AppIcon name="left" /><span>退出</span>
        </button>
        <div class="replay-stage-heading">
          <h2 :id="titleId">{{ title }}</h2><span v-if="subtitle">{{ subtitle }}</span>
        </div>
        <div class="replay-stage-tools"><slot name="tools" /></div>
      </header>
      <main class="replay-stage-content"><slot /></main>
      <footer class="replay-stage-footer"><slot name="transport" /></footer>
    </dialog>
  </Teleport>
</template>

<style>
.replay-stage {
  --replay-ink: #f6f0de;
  --replay-muted: #c4d0bd;
  --replay-edge: #c2c9a241;
  --replay-accent: #f5d591;
  --replay-play-ink: #18261e;
  position: fixed;
  inset: 0;
  width: 100%;
  height: 100dvh;
  max-width: none;
  max-height: none;
  margin: 0;
  padding: 0;
  border: 0;
  background: radial-gradient(ellipse at 50% 32%, #244c39, #12271e 78%);
  color: var(--replay-ink);
  overflow: hidden;
  overscroll-behavior: contain;
  color-scheme: dark;
  font-family: system-ui, "PingFang SC", "Microsoft Yahei", sans-serif;
}
.replay-stage[open] { display: grid; grid-template-rows: auto minmax(0, 1fr) auto; }
.replay-stage-header, .replay-stage-footer { background: #101f19; }
.replay-stage-header {
  display: grid;
  grid-template-columns: 1fr auto 1fr;
  align-items: center;
  gap: 12px;
  min-height: 64px;
  padding: max(8px, env(safe-area-inset-top)) max(20px, env(safe-area-inset-right)) 8px max(20px, env(safe-area-inset-left));
  border-bottom: 1px solid var(--replay-edge);
}
.replay-stage-heading { display: flex; align-items: baseline; gap: 12px; text-align: center; }
.replay-stage-heading h2 { margin: 0; font-size: clamp(17px, 2.4vw, 24px); line-height: 1.22; font-weight: 680; }
.replay-stage-heading > span { color: var(--replay-muted); font-size: 13px; white-space: nowrap; }
.replay-stage-tools { display: flex; align-items: center; justify-content: flex-end; gap: 8px; }
.replay-stage-button {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  justify-self: start;
  gap: 7px;
  min-height: 44px;
  padding: 6px 13px;
  border: 1px solid var(--replay-edge);
  border-radius: 11px;
  color: inherit;
  background: #e5eedb0c;
  font: inherit;
  font-size: 14px;
  white-space: nowrap;
  cursor: pointer;
}
.replay-stage-button:hover, .replay-stage-button[aria-expanded="true"] { background: #e5eedb21; }
.replay-stage-button:disabled { opacity: .48; cursor: default; }
.replay-stage-button:focus-visible, .replay-stage :is(input, select, button):focus-visible { outline: 2px solid var(--replay-accent); outline-offset: 2px; }
.replay-stage-content { position: relative; min-width: 0; min-height: 0; }
.replay-stage-footer {
  padding: 5px max(20px, env(safe-area-inset-right)) max(9px, env(safe-area-inset-bottom)) max(20px, env(safe-area-inset-left));
  border-top: 1px solid var(--replay-edge);
}
@media (max-width: 600px), (max-height: 500px) {
  .replay-stage-header {
    min-height: 52px;
    gap: 7px;
    padding: max(4px, env(safe-area-inset-top)) max(10px, env(safe-area-inset-right)) 4px max(10px, env(safe-area-inset-left));
  }
  .replay-stage-button { min-height: 39px; padding-inline: 9px; font-size: 13px; }
  .replay-stage-footer { padding-inline: max(10px, env(safe-area-inset-left)) max(10px, env(safe-area-inset-right)); }
}
@media (max-width: 520px) {
  .replay-stage-heading { display: grid; gap: 2px; }
  .replay-stage-heading > span { font-size: 11px; }
}
</style>
