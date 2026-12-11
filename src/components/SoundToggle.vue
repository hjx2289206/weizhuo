<script setup lang="ts">
/** Header sound switch: one shared reactive state, persisted in localStorage. */
import AppIcon from './AppIcon.vue';
import { soundOn, toggleSound, unlockAudio } from '../sound';

/** `label` shows the switch as a labelled row, e.g. inside the table's overflow menu. */
defineProps<{ label?: boolean }>();

const on = soundOn;

function click(): void {
  toggleSound();
  // Turning sounds on is itself a gesture, so lift any autoplay block right here.
  if (on.value) unlockAudio();
}
</script>

<template>
  <button
    class="sound-toggle"
    :class="{ 'has-label': label }"
    type="button"
    :aria-pressed="on"
    :title="on ? '关闭音效' : '开启音效'"
    :aria-label="on ? '关闭音效' : '开启音效'"
    @click="click"
  >
    <AppIcon :name="on ? 'volume' : 'muted'" />
    <span v-if="label" class="sound-toggle-label">{{ on ? '音效已开' : '音效已关' }}</span>
  </button>
</template>
