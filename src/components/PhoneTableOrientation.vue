<script setup lang="ts">
import { useGameScreen } from '../siteScreen';
import AppIcon from './AppIcon.vue';

defineProps<{ playing: boolean }>();
const emit = defineEmits<{ leave: [] }>();
const screen = useGameScreen();
</script>

<template>
  <div
    v-if="playing && !screen.landscape.value"
    class="phone-screen-gate"
    role="dialog"
    aria-label="横屏牌局"
  >
    <div class="phone-screen-panel">
      <AppIcon class="phone-rotate-icon" name="rotate" />
      <h2>横过来，继续打牌</h2>
      <p class="phone-screen-hint">座位已保留。把手机横过来即可继续。</p>
      <button
        v-if="screen.supported.value"
        class="button primary"
        type="button"
        :disabled="screen.busy.value"
        @click="screen.enter"
      >
        尝试横屏全屏
      </button>
      <p v-if="screen.limited.value" class="phone-screen-hint">{{ screen.note.value }}</p>
      <button class="gate-leave" type="button" @click="emit('leave')" aria-label="返回大厅">
        <AppIcon name="home" />
        <span>返回大厅</span>
      </button>
    </div>
  </div>
</template>
